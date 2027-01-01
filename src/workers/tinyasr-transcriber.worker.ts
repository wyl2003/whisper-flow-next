/// <reference lib="webworker" />

import type { Language } from '../store/transcription-store'
import {
  TINYASR_CACHE_NAME,
  TINYASR_FALLBACK_MIRROR_HOSTS,
  TINYASR_HF_BASE_URL,
  TINYASR_MIN_LID_CONFIDENCE,
  TINYASR_MODELS_V10,
  TINYLID_CANDIDATES,
  appLanguageToTinyasrCode,
  extractModelFileName,
  getAutoFallbackLanguage,
  normalizeTinyAsrCode,
  resolveModels,
  rewriteModelUrlForHost,
  type TinyAsrModelEntry,
  type TinyAsrWord,
} from '../lib/tinyasr-models'

const ctx = self as unknown as DedicatedWorkerGlobalScope

const SAMPLE_RATE = 16000
const PUSH_CHUNK_SAMPLES = 80_000 // 5 seconds at 16 kHz
const LID_FIRST_WINDOW_SAMPLES = 60 * SAMPLE_RATE // 60 seconds
const LID_MAX_WINDOW_SAMPLES = 300 * SAMPLE_RATE // 5 minutes cap
const ERR_BUF_LEN = 512
const LID_LANG_OUT_LEN = 64

const WASM_RELAXED_PATH = '/wasm/tinyasr/tinyasr-relaxed.wasm'
const WASM_SIMD128_PATH = '/wasm/tinyasr/tinyasr.wasm'

export interface TinyAsrTranscribeRequest {
  jobId?: number
  audio: Float32Array
  language: Language
  beam: 1 | 4
  prompt?: string | null
  uiLocale?: string
}

export type TinyAsrWorkerErrorCode =
  | 'wasm-init-failed'
  | 'model-download-failed'
  | 'model-load-failed'
  | 'transcription-failed'

export type TinyAsrWorkerResponse =
  | {
      jobId?: number
      status: 'stage'
      stage: 'loading-wasm' | 'detecting-language' | 'loading-model' | 'transcribing'
      progress?: number
    }
  | {
      jobId?: number
      status: 'download'
      file: string
      loaded: number
      total: number
      progress: number
      cached?: boolean
    }
  | {
      jobId?: number
      status: 'progress'
      progress: number
      positionSec: number
      durationSec: number
    }
  | {
      jobId?: number
      status: 'complete'
      data: {
        words: TinyAsrWord[]
        language: string
        modelFile: string
        rtf: number
        wasmVariant: 'relaxed' | 'simd128'
      }
    }
  | {
      jobId?: number
      status: 'error'
      data: {
        code: TinyAsrWorkerErrorCode
        message: string
      }
    }

interface TinyAsrWasmExports {
  memory: WebAssembly.Memory
  tinyasr_alloc(n: number): number
  tinyasr_dealloc(p: number, n: number): void
  tinylid_alloc(len: number): number
  tinylid_dealloc(p: number, len: number): void
  tinyasr_version(): number
  tinyasr_load(
    asrPtr: number,
    asrLen: number,
    vadPtr: number,
    vadLen: number,
    errPtr: number,
    errLen: number
  ): number
  tinyasr_set_para(
    m: number,
    paraPtr: number,
    paraLen: number,
    errPtr: number,
    errLen: number
  ): number
  tinyasr_free(m: number): void
  tinyasr_file_new(
    m: number,
    langPtr: number,
    beam: number,
    errPtr: number,
    errLen: number
  ): number
  tinyasr_file_set_context(
    f: number,
    titlePtr: number,
    descPtr: number,
    captionPtr: number,
    score: number
  ): void
  tinyasr_file_push(f: number, pcmPtr: number, nSamples: number): void
  tinyasr_file_next(f: number): number
  tinyasr_file_finish(f: number): void
  tinyasr_file_position(f: number): number
  tinyasr_file_lang(f: number): number
  tinyasr_file_free(f: number): void
  tinylid_load(dataPtr: number, len: number): number
  tinylid_free(h: number): void
  tinylid_set_vad(h: number, vadPtr: number, len: number): number
  tinylid_detect(
    h: number,
    audioPtr: number,
    nSamples: number,
    candidatesPtr: number,
    langOutPtr: number,
    langLen: number,
    pOutPtr: number
  ): number
}

interface WasmState {
  exports: TinyAsrWasmExports
  libVersion: number
  wasmVariant: 'relaxed' | 'simd128'
  models: Map<string, TinyAsrModelEntry>
}

class TinyAsrWorkerError extends Error {
  readonly code: TinyAsrWorkerErrorCode

  constructor(code: TinyAsrWorkerErrorCode, message: string) {
    super(message)
    this.name = 'TinyAsrWorkerError'
    this.code = code
  }
}

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8')

// Replaced at bundle time by scripts/build-worker.mjs define
const ENV_HF_ENDPOINT_OVERRIDE: string = process.env.NEXT_PUBLIC_HF_ENDPOINT || ''

let wasmStatePromise: Promise<WasmState> | null = null
let activeHostIndex = 0
let sileroVadBytes: Uint8Array | null = null
let sileroVadFromCache = false
let sileroVadValidated = false
let tinyparBytes: Uint8Array | null = null
let tinyparFromCache = false
let tinyparAttempted = false
let tinylidHandle = 0
let activeModelHandle = 0
let activeModelUrl: string | null = null
let activeModelFile: string | null = null
let activeJobId: number | undefined = undefined
let jobQueue: Promise<void> = Promise.resolve()

const resetWasmState = () => {
  wasmStatePromise = null
  tinylidHandle = 0
  activeModelHandle = 0
  activeModelUrl = null
  activeModelFile = null
  sileroVadBytes = null
  sileroVadFromCache = false
  sileroVadValidated = false
  tinyparBytes = null
  tinyparFromCache = false
  tinyparAttempted = false
}

const postMessageTyped = (message: TinyAsrWorkerResponse) => {
  if (activeJobId !== undefined && message.jobId === undefined) {
    ctx.postMessage({ ...message, jobId: activeJobId })
  } else {
    ctx.postMessage(message)
  }
}

const ensureTrailingSlash = (host: string): string =>
  host.endsWith('/') ? host : `${host}/`

const getHostCandidates = (): string[] => {
  const hosts: string[] = []
  const envHost = ENV_HF_ENDPOINT_OVERRIDE.trim()
  if (envHost) {
    hosts.push(ensureTrailingSlash(envHost))
  }
  for (const host of [TINYASR_HF_BASE_URL, ...TINYASR_FALLBACK_MIRROR_HOSTS]) {
    const normalized = ensureTrailingSlash(host)
    if (!hosts.includes(normalized)) {
      hosts.push(normalized)
    }
  }
  return hosts
}

// Always create fresh views from exports.memory.buffer after any alloc or WASM call
const memU8 = (ex: TinyAsrWasmExports): Uint8Array => new Uint8Array(ex.memory.buffer)
const memDataView = (ex: TinyAsrWasmExports): DataView => new DataView(ex.memory.buffer)

const readCString = (ex: TinyAsrWasmExports, ptr: number): string => {
  if (ptr === 0) {
    return ''
  }
  const u8 = memU8(ex)
  let end = ptr
  while (end < u8.length && u8[end] !== 0) {
    end += 1
  }
  return textDecoder.decode(u8.slice(ptr, end))
}

const freeTinyAsr = (ex: TinyAsrWasmExports, ptr: number, len: number) => {
  // tinyasr_dealloc has no NULL guard
  if (ptr !== 0) {
    ex.tinyasr_dealloc(ptr, Math.max(1, len))
  }
}

const freeTinylid = (ex: TinyAsrWasmExports, ptr: number, len: number) => {
  if (ptr !== 0) {
    ex.tinylid_dealloc(ptr, Math.max(1, len))
  }
}

const allocTinyAsrBytes = (ex: TinyAsrWasmExports, bytes: Uint8Array): { ptr: number; len: number } => {
  const len = Math.max(1, bytes.byteLength)
  const ptr = ex.tinyasr_alloc(len)
  if (ptr === 0) {
    throw new TinyAsrWorkerError('model-load-failed', 'tinyasr_alloc returned NULL')
  }
  if (bytes.byteLength > 0) {
    memU8(ex).set(bytes, ptr)
  }
  return { ptr, len }
}

const allocTinyAsrCString = (ex: TinyAsrWasmExports, text: string): { ptr: number; len: number } => {
  const encoded = textEncoder.encode(text)
  const len = encoded.byteLength + 1
  const ptr = ex.tinyasr_alloc(len)
  if (ptr === 0) {
    throw new TinyAsrWorkerError('transcription-failed', 'tinyasr_alloc returned NULL for C string')
  }
  const u8 = memU8(ex)
  u8.set(encoded, ptr)
  u8[ptr + encoded.byteLength] = 0
  return { ptr, len }
}

const allocTinyAsrErrBuf = (ex: TinyAsrWasmExports, len = ERR_BUF_LEN): { ptr: number; len: number } => {
  const ptr = ex.tinyasr_alloc(len)
  if (ptr === 0) {
    throw new TinyAsrWorkerError('model-load-failed', 'tinyasr_alloc returned NULL for error buffer')
  }
  // Always zero err[0] before calling tinyasr_load / tinyasr_set_para / tinyasr_file_new
  memU8(ex)[ptr] = 0
  return { ptr, len }
}

const allocTinylidBytes = (ex: TinyAsrWasmExports, bytes: Uint8Array): { ptr: number; len: number } => {
  const len = Math.max(1, bytes.byteLength)
  const ptr = ex.tinylid_alloc(len)
  if (ptr === 0) {
    throw new TinyAsrWorkerError('model-load-failed', 'tinylid_alloc returned NULL')
  }
  if (bytes.byteLength > 0) {
    memU8(ex).set(bytes, ptr)
  }
  return { ptr, len }
}

const allocTinylidCString = (ex: TinyAsrWasmExports, text: string): { ptr: number; len: number } => {
  const encoded = textEncoder.encode(text)
  const len = encoded.byteLength + 1
  const ptr = ex.tinylid_alloc(len)
  if (ptr === 0) {
    throw new TinyAsrWorkerError('model-load-failed', 'tinylid_alloc returned NULL for C string')
  }
  const u8 = memU8(ex)
  u8.set(encoded, ptr)
  u8[ptr + encoded.byteLength] = 0
  return { ptr, len }
}

const openModelCache = async (): Promise<Cache | null> => {
  if (typeof caches === 'undefined') {
    return null
  }
  try {
    return await caches.open(TINYASR_CACHE_NAME)
  } catch (error) {
    console.warn('Cache API unavailable for TinyASR models:', error)
    return null
  }
}

const evictCacheEntry = async (canonicalUrl: string): Promise<void> => {
  const cache = await openModelCache()
  if (!cache) {
    return
  }
  try {
    await cache.delete(canonicalUrl)
  } catch (error) {
    console.warn('Failed to evict TinyASR cache entry:', canonicalUrl, error)
  }
}

const maybeGunzip = async (bytes: Uint8Array): Promise<Uint8Array> => {
  // Check gzip magic bytes 0x1f 0x8b before decompressing
  if (bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    if (typeof DecompressionStream === 'undefined') {
      throw new TinyAsrWorkerError(
        'wasm-init-failed',
        'DecompressionStream is not supported in this browser'
      )
    }
    const copy = new Uint8Array(bytes.byteLength)
    copy.set(bytes)
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'))
    const decompressedBuffer = await new Response(stream).arrayBuffer()
    return new Uint8Array(decompressedBuffer)
  }
  return bytes
}

const readResponseWithProgress = async (
  response: Response,
  fileName: string,
  fallbackTotal: number
): Promise<Uint8Array> => {
  const contentLengthHeader = response.headers.get('content-length')
  const parsedLength = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : Number.NaN
  const total = Number.isFinite(parsedLength) && parsedLength > 0 ? parsedLength : fallbackTotal

  if (!response.body) {
    const buffer = await response.arrayBuffer()
    const raw = new Uint8Array(buffer)
    postMessageTyped({
      status: 'download',
      file: fileName,
      loaded: raw.byteLength,
      total: raw.byteLength,
      progress: 1,
      cached: false,
    })
    return raw
  }

  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  let lastReportTime = 0
  let lastReportPct = -1

  postMessageTyped({
    status: 'download',
    file: fileName,
    loaded: 0,
    total,
    progress: 0,
    cached: false,
  })

  while (true) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    if (value && value.byteLength > 0) {
      chunks.push(value)
      loaded += value.byteLength
      const progress = total > 0 ? Math.min(1, loaded / total) : 0
      const pct = Math.floor(progress * 100)
      const now = performance.now()
      if (pct !== lastReportPct && (now - lastReportTime >= 80 || pct >= 100)) {
        lastReportTime = now
        lastReportPct = pct
        postMessageTyped({
          status: 'download',
          file: fileName,
          loaded,
          total: Math.max(total, loaded),
          progress,
          cached: false,
        })
      }
    }
  }

  const combined = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    combined.set(chunk, offset)
    offset += chunk.byteLength
  }

  postMessageTyped({
    status: 'download',
    file: fileName,
    loaded,
    total: Math.max(total, loaded),
    progress: 1,
    cached: false,
  })

  return combined
}

const fetchModelBytes = async (
  entry: TinyAsrModelEntry,
  options?: { bypassCache?: boolean }
): Promise<{ bytes: Uint8Array; fromCache: boolean }> => {
  const fileName = extractModelFileName(entry.url)
  const cache = await openModelCache()

  if (!options?.bypassCache && cache) {
    try {
      const cachedResponse = await cache.match(entry.url)
      if (cachedResponse && cachedResponse.ok) {
        const cachedRaw = new Uint8Array(await cachedResponse.arrayBuffer())
        if (cachedRaw.byteLength > 0) {
          try {
            const decompressed = await maybeGunzip(cachedRaw)
            postMessageTyped({
              status: 'download',
              file: fileName,
              loaded: cachedRaw.byteLength,
              total: cachedRaw.byteLength,
              progress: 1,
              cached: true,
            })
            return { bytes: decompressed, fromCache: true }
          } catch (decompressError) {
            console.warn(`Cached TinyASR model ${fileName} failed decompression; evicting`, decompressError)
            await evictCacheEntry(entry.url)
          }
        }
      }
    } catch (cacheError) {
      console.warn(`Failed to read TinyASR cache for ${fileName}:`, cacheError)
    }
  }

  const candidates = getHostCandidates()
  const attemptOrder = [
    ...candidates.slice(activeHostIndex),
    ...candidates.slice(0, activeHostIndex),
  ]

  let lastError: unknown = null

  for (const host of attemptOrder) {
    const requestUrl = rewriteModelUrlForHost(entry.url, host)
    try {
      const response = await fetch(requestUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
      })
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} fetching ${requestUrl}`)
      }

      const rawBytes = await readResponseWithProgress(response, fileName, entry.sizeBytes)
      if (rawBytes.byteLength === 0) {
        throw new Error(`Empty response body from ${requestUrl}`)
      }

      const decompressed = await maybeGunzip(rawBytes)

      const hostIdx = candidates.indexOf(host)
      if (hostIdx >= 0) {
        activeHostIndex = hostIdx
      }

      if (cache) {
        try {
          const cacheCopy = new Uint8Array(rawBytes.byteLength)
          cacheCopy.set(rawBytes)
          await cache.put(
            entry.url,
            new Response(cacheCopy, {
              status: 200,
              headers: {
                'Content-Type': 'application/octet-stream',
                'Content-Length': String(cacheCopy.byteLength),
              },
            })
          )
        } catch (putError) {
          console.warn(`Failed to cache TinyASR model ${fileName}:`, putError)
        }
      }

      return { bytes: decompressed, fromCache: false }
    } catch (error) {
      lastError = error
      console.warn(`Failed to download ${fileName} from ${host}:`, error)
    }
  }

  throw new TinyAsrWorkerError(
    'model-download-failed',
    lastError instanceof Error
      ? `Failed to download ${fileName}: ${lastError.message}`
      : `Failed to download ${fileName}`
  )
}

const fetchWasmBytes = async (path: string): Promise<ArrayBuffer | null> => {
  try {
    const response = await fetch(path, { credentials: 'same-origin' })
    if (!response.ok) {
      return null
    }
    return await response.arrayBuffer()
  } catch {
    return null
  }
}

const ensureWasm = async (): Promise<WasmState> => {
  if (!wasmStatePromise) {
    wasmStatePromise = (async () => {
      postMessageTyped({ status: 'stage', stage: 'loading-wasm' })

      let wasmBytes: ArrayBuffer | null = null
      let wasmVariant: 'relaxed' | 'simd128' = 'relaxed'

      const relaxedBytes = await fetchWasmBytes(WASM_RELAXED_PATH)
      if (relaxedBytes && WebAssembly.validate(relaxedBytes)) {
        wasmBytes = relaxedBytes
        wasmVariant = 'relaxed'
      } else {
        const simdBytes = await fetchWasmBytes(WASM_SIMD128_PATH)
        if (!simdBytes || !WebAssembly.validate(simdBytes)) {
          throw new TinyAsrWorkerError(
            'wasm-init-failed',
            'Browser does not support WebAssembly SIMD128 or WASM binary could not be fetched'
          )
        }
        wasmBytes = simdBytes
        wasmVariant = 'simd128'
      }

      try {
        const instantiated = await WebAssembly.instantiate(wasmBytes, {
          env: {
            now: () => performance.now() / 1000,
          },
        })
        const exports = instantiated.instance.exports as unknown as TinyAsrWasmExports
        const libVersion = exports.tinyasr_version()
        if (!Number.isFinite(libVersion) || libVersion <= 0) {
          throw new Error(`Unexpected tinyasr_version(): ${libVersion}`)
        }
        const models = resolveModels(TINYASR_MODELS_V10, libVersion)
        return {
          exports,
          libVersion,
          wasmVariant,
          models,
        }
      } catch (error) {
        if (error instanceof TinyAsrWorkerError) {
          throw error
        }
        throw new TinyAsrWorkerError(
          'wasm-init-failed',
          error instanceof Error ? error.message : 'Failed to instantiate TinyASR WASM module'
        )
      }
    })().catch((error) => {
      wasmStatePromise = null
      throw error
    })
  }
  return wasmStatePromise
}

const ensureSileroVad = async (
  models: Map<string, TinyAsrModelEntry>,
  options?: { bypassCache?: boolean }
): Promise<Uint8Array> => {
  if (sileroVadBytes && !options?.bypassCache) {
    return sileroVadBytes
  }
  const vadEntry = models.get('silero-vad')
  if (!vadEntry) {
    throw new TinyAsrWorkerError('model-load-failed', 'silero-vad model entry not found')
  }
  const { bytes, fromCache } = await fetchModelBytes(vadEntry, options)
  sileroVadBytes = bytes
  sileroVadFromCache = fromCache
  return bytes
}

const applyTinyparToModel = (
  ex: TinyAsrWasmExports,
  modelHandle: number,
  paraBytes: Uint8Array
): { ok: boolean; reason: string } => {
  let paraAlloc: { ptr: number; len: number } | null = null
  let errAlloc: { ptr: number; len: number } | null = null
  let wasmTrapped = false
  try {
    paraAlloc = allocTinyAsrBytes(ex, paraBytes)
    errAlloc = allocTinyAsrErrBuf(ex)
    // tinyasr_set_para returns 1 on success, 0 on failure
    const rc = ex.tinyasr_set_para(
      modelHandle,
      paraAlloc.ptr,
      paraBytes.byteLength,
      errAlloc.ptr,
      errAlloc.len
    )
    if (rc !== 1) {
      return { ok: false, reason: readCString(ex, errAlloc.ptr) }
    }
    return { ok: true, reason: '' }
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) {
      wasmTrapped = true
    }
    throw error
  } finally {
    if (!wasmTrapped) {
      if (paraAlloc) {
        freeTinyAsr(ex, paraAlloc.ptr, paraAlloc.len)
      }
      if (errAlloc) {
        freeTinyAsr(ex, errAlloc.ptr, errAlloc.len)
      }
    }
  }
}

const ensureTinyparBestEffort = async (
  models: Map<string, TinyAsrModelEntry>,
  options?: { bypassCache?: boolean }
): Promise<{ bytes: Uint8Array; fromCache: boolean } | null> => {
  if (tinyparAttempted && tinyparBytes && !options?.bypassCache) {
    return { bytes: tinyparBytes, fromCache: tinyparFromCache }
  }
  const paraEntry = models.get('tinypar')
  if (!paraEntry) {
    return null
  }
  tinyparAttempted = true
  try {
    const fetched = await fetchModelBytes(paraEntry, options)
    tinyparBytes = fetched.bytes
    tinyparFromCache = fetched.fromCache
    return fetched
  } catch (error) {
    tinyparAttempted = false
    console.warn('Optional tinypar model unavailable; continuing without auto-paragraphing:', error)
    return null
  }
}

const attachTinyparBestEffort = async (state: WasmState, modelHandle: number): Promise<void> => {
  if (modelHandle === 0) {
    return
  }
  const paraEntry = state.models.get('tinypar')
  if (!paraEntry) {
    return
  }

  const fetched = await ensureTinyparBestEffort(state.models)
  if (!fetched || fetched.bytes.byteLength === 0) {
    return
  }

  try {
    const firstResult = applyTinyparToModel(state.exports, modelHandle, fetched.bytes)
    if (firstResult.ok) {
      return
    }

    console.warn('tinyasr_set_para failed; continuing without auto-paragraphing:', firstResult.reason)
    await evictCacheEntry(paraEntry.url)
    tinyparBytes = null
    tinyparFromCache = false
    tinyparAttempted = false

    if (fetched.fromCache) {
      const retryFetched = await ensureTinyparBestEffort(state.models, { bypassCache: true })
      if (!retryFetched || retryFetched.bytes.byteLength === 0) {
        return
      }
      const retryResult = applyTinyparToModel(state.exports, modelHandle, retryFetched.bytes)
      if (!retryResult.ok) {
        console.warn(
          'tinyasr_set_para retry failed; continuing without auto-paragraphing:',
          retryResult.reason
        )
        await evictCacheEntry(paraEntry.url)
        tinyparBytes = null
        tinyparFromCache = false
        tinyparAttempted = false
      }
    }
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) {
      throw error
    }
    tinyparAttempted = false
    console.warn('Optional tinypar attach error; continuing without auto-paragraphing:', error)
  }
}

const ensureTinylid = async (state: WasmState): Promise<number> => {
  if (tinylidHandle !== 0) {
    return tinylidHandle
  }

  const lidEntry = state.models.get('tinylid')
  if (!lidEntry) {
    throw new TinyAsrWorkerError('model-load-failed', 'tinylid model entry not found')
  }

  const loadLidHandle = (bytes: Uint8Array): number => {
    let buf: { ptr: number; len: number } | null = null
    let wasmTrapped = false
    try {
      buf = allocTinylidBytes(state.exports, bytes)
      return state.exports.tinylid_load(buf.ptr, bytes.byteLength)
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        wasmTrapped = true
      }
      throw error
    } finally {
      if (!wasmTrapped && buf) {
        freeTinylid(state.exports, buf.ptr, buf.len)
      }
    }
  }

  const firstFetch = await fetchModelBytes(lidEntry)
  let handle = loadLidHandle(firstFetch.bytes)

  if (handle === 0 && firstFetch.fromCache) {
    await evictCacheEntry(lidEntry.url)
    const retryFetch = await fetchModelBytes(lidEntry, { bypassCache: true })
    handle = loadLidHandle(retryFetch.bytes)
  }

  if (handle === 0) {
    await evictCacheEntry(lidEntry.url)
    throw new TinyAsrWorkerError('model-load-failed', 'Failed to load tinylid.bin model')
  }

  // Attach Silero VAD to TinyLID (tinylid_set_vad returns 0 on success, -1 on error!)
  const attachVad = (vad: Uint8Array): number => {
    let vadBuf: { ptr: number; len: number } | null = null
    let wasmTrapped = false
    try {
      vadBuf = allocTinylidBytes(state.exports, vad)
      return state.exports.tinylid_set_vad(handle, vadBuf.ptr, vad.byteLength)
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        wasmTrapped = true
      }
      throw error
    } finally {
      if (!wasmTrapped && vadBuf) {
        freeTinylid(state.exports, vadBuf.ptr, vadBuf.len)
      }
    }
  }

  try {
    let vadBytes = await ensureSileroVad(state.models)
    let vadRc = attachVad(vadBytes)
    if (vadRc !== 0 && sileroVadFromCache) {
      const vadEntry = state.models.get('silero-vad')
      if (vadEntry) {
        await evictCacheEntry(vadEntry.url)
      }
      sileroVadBytes = null
      sileroVadFromCache = false
      vadBytes = await ensureSileroVad(state.models, { bypassCache: true })
      vadRc = attachVad(vadBytes)
    }
    if (vadRc !== 0) {
      const vadEntry = state.models.get('silero-vad')
      if (vadEntry) {
        await evictCacheEntry(vadEntry.url)
      }
      sileroVadBytes = null
      sileroVadFromCache = false
      console.warn('tinylid_set_vad returned error (-1); proceeding without VAD for LID')
    } else {
      sileroVadValidated = true
    }
  } catch (error) {
    if (!(error instanceof WebAssembly.RuntimeError)) {
      state.exports.tinylid_free(handle)
    }
    throw error
  }

  tinylidHandle = handle
  return handle
}

const detectLanguageSlice = (
  ex: TinyAsrWasmExports,
  lidHandle: number,
  audioSlice: Float32Array,
  candidates: string
): { rc: number; language: string; probability: number } => {
  const pcmByteLen = Math.max(4, audioSlice.length * 4)
  let pcmPtr = 0
  let candAlloc: { ptr: number; len: number } | null = null
  let langOutPtr = 0
  let pOutPtr = 0
  let wasmTrapped = false

  try {
    pcmPtr = ex.tinylid_alloc(pcmByteLen)
    if (pcmPtr === 0) {
      throw new TinyAsrWorkerError('transcription-failed', 'tinylid_alloc failed for PCM buffer')
    }
    candAlloc = allocTinylidCString(ex, candidates)
    langOutPtr = ex.tinylid_alloc(LID_LANG_OUT_LEN)
    pOutPtr = ex.tinylid_alloc(4)

    if (langOutPtr === 0 || pOutPtr === 0) {
      throw new TinyAsrWorkerError('transcription-failed', 'tinylid_alloc failed for LID outputs')
    }

    // Re-wrap memory buffer AFTER all allocations complete
    new Float32Array(ex.memory.buffer, pcmPtr, audioSlice.length).set(audioSlice)
    memU8(ex)[langOutPtr] = 0
    memDataView(ex).setFloat32(pOutPtr, 0, true)

    const rc = ex.tinylid_detect(
      lidHandle,
      pcmPtr,
      audioSlice.length,
      candAlloc.ptr,
      langOutPtr,
      LID_LANG_OUT_LEN,
      pOutPtr
    )

    // ONLY read *p_out and lang_out when rc === 1
    if (rc === 1) {
      const language = readCString(ex, langOutPtr)
      const probability = memDataView(ex).getFloat32(pOutPtr, true)
      return { rc, language, probability }
    }

    return { rc, language: '', probability: 0 }
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) {
      wasmTrapped = true
    }
    throw error
  } finally {
    if (!wasmTrapped) {
      freeTinylid(ex, pcmPtr, pcmByteLen)
      if (candAlloc) {
        freeTinylid(ex, candAlloc.ptr, candAlloc.len)
      }
      freeTinylid(ex, langOutPtr, LID_LANG_OUT_LEN)
      freeTinylid(ex, pOutPtr, 4)
    }
  }
}

const detectLanguageAuto = async (
  state: WasmState,
  audio: Float32Array,
  uiLocale?: string
): Promise<string> => {
  const fallback = getAutoFallbackLanguage(uiLocale)
  if (audio.length === 0) {
    return fallback
  }

  postMessageTyped({ status: 'stage', stage: 'detecting-language', progress: 0 })
  const lidHandle = await ensureTinylid(state)
  postMessageTyped({ status: 'stage', stage: 'detecting-language', progress: 1 })

  const firstSlice = audio.subarray(0, Math.min(audio.length, LID_FIRST_WINDOW_SAMPLES))
  let detection = detectLanguageSlice(state.exports, lidHandle, firstSlice, TINYLID_CANDIDATES)

  // If first 60s had no speech (rc === 0) and audio is longer, scan next window up to 5 minutes
  if (detection.rc === 0 && audio.length > LID_FIRST_WINDOW_SAMPLES) {
    const nextEnd = Math.min(audio.length, LID_MAX_WINDOW_SAMPLES)
    const retrySlice = audio.subarray(LID_FIRST_WINDOW_SAMPLES, nextEnd)
    if (retrySlice.length > 0) {
      detection = detectLanguageSlice(state.exports, lidHandle, retrySlice, TINYLID_CANDIDATES)
    }
  }

  if (
    detection.rc === 1 &&
    detection.probability >= TINYASR_MIN_LID_CONFIDENCE &&
    detection.language &&
    state.models.has(normalizeTinyAsrCode(detection.language))
  ) {
    return detection.language
  }

  return fallback
}

const loadAsrHandle = (
  ex: TinyAsrWasmExports,
  asrBytes: Uint8Array,
  vadBytes: Uint8Array
): { handle: number; error: string } => {
  let asrAlloc: { ptr: number; len: number } | null = null
  let vadAlloc: { ptr: number; len: number } | null = null
  let errAlloc: { ptr: number; len: number } | null = null
  let wasmTrapped = false

  try {
    asrAlloc = allocTinyAsrBytes(ex, asrBytes)
    vadAlloc = allocTinyAsrBytes(ex, vadBytes)
    errAlloc = allocTinyAsrErrBuf(ex)

    const handle = ex.tinyasr_load(
      asrAlloc.ptr,
      asrBytes.byteLength,
      vadAlloc.ptr,
      vadBytes.byteLength,
      errAlloc.ptr,
      errAlloc.len
    )
    const error = handle === 0 ? readCString(ex, errAlloc.ptr) : ''
    return { handle, error }
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) {
      wasmTrapped = true
    }
    throw error
  } finally {
    if (!wasmTrapped) {
      if (asrAlloc) {
        freeTinyAsr(ex, asrAlloc.ptr, asrAlloc.len)
      }
      if (vadAlloc) {
        freeTinyAsr(ex, vadAlloc.ptr, vadAlloc.len)
      }
      if (errAlloc) {
        freeTinyAsr(ex, errAlloc.ptr, errAlloc.len)
      }
    }
  }
}

const ensureActiveModel = async (
  state: WasmState,
  targetEntry: TinyAsrModelEntry
): Promise<{ handle: number; modelFile: string }> => {
  if (activeModelHandle !== 0 && activeModelUrl === targetEntry.url && activeModelFile) {
    return { handle: activeModelHandle, modelFile: activeModelFile }
  }

  postMessageTyped({ status: 'stage', stage: 'loading-model', progress: 0 })

  let vadBytes = await ensureSileroVad(state.models)
  const firstAsrFetch = await fetchModelBytes(targetEntry)
  let asrBytes = firstAsrFetch.bytes

  postMessageTyped({ status: 'stage', stage: 'loading-model', progress: 1 })

  // Free old language pack BEFORE loading the new one into WASM memory to avoid doubling WASM heap (~115 MiB -> ~230 MiB)
  if (activeModelHandle !== 0) {
    state.exports.tinyasr_free(activeModelHandle)
    activeModelHandle = 0
    activeModelUrl = null
    activeModelFile = null
  }

  let loaded = loadAsrHandle(state.exports, asrBytes, vadBytes)

  if (loaded.handle === 0 && (firstAsrFetch.fromCache || sileroVadFromCache)) {
    if (firstAsrFetch.fromCache) {
      await evictCacheEntry(targetEntry.url)
      const retryAsr = await fetchModelBytes(targetEntry, { bypassCache: true })
      asrBytes = retryAsr.bytes
    }
    if (sileroVadFromCache) {
      const vadEntry = state.models.get('silero-vad')
      if (vadEntry) {
        await evictCacheEntry(vadEntry.url)
      }
      sileroVadBytes = null
      sileroVadFromCache = false
      vadBytes = await ensureSileroVad(state.models, { bypassCache: true })
    }
    loaded = loadAsrHandle(state.exports, asrBytes, vadBytes)
  }

  if (loaded.handle === 0) {
    await evictCacheEntry(targetEntry.url)
    const vadEntry = state.models.get('silero-vad')
    if (vadEntry && !sileroVadValidated) {
      await evictCacheEntry(vadEntry.url)
      sileroVadBytes = null
      sileroVadFromCache = false
    }
    throw new TinyAsrWorkerError(
      'model-load-failed',
      loaded.error || `Failed to load TinyASR model ${extractModelFileName(targetEntry.url)}`
    )
  }

  sileroVadValidated = true
  activeModelHandle = loaded.handle
  activeModelUrl = targetEntry.url
  activeModelFile = extractModelFileName(targetEntry.url)

  await attachTinyparBestEffort(state, activeModelHandle)

  return { handle: activeModelHandle, modelFile: activeModelFile }
}

const runTranscription = async (request: TinyAsrTranscribeRequest): Promise<void> => {
  activeJobId = request.jobId
  try {
    const state = await ensureWasm()
    const ex = state.exports
    const audio = request.audio
    const beam = request.beam === 1 ? 1 : 4

    const explicitCode = appLanguageToTinyasrCode(request.language)
    const targetLang =
      explicitCode ?? (await detectLanguageAuto(state, audio, request.uiLocale))

    const targetEntry = state.models.get(normalizeTinyAsrCode(targetLang))
    if (!targetEntry) {
      throw new TinyAsrWorkerError(
        'model-load-failed',
        `No TinyASR v${state.libVersion} model found for language "${targetLang}"`
      )
    }

    if (audio.length === 0) {
      postMessageTyped({
        status: 'complete',
        data: {
          words: [],
          language: targetLang,
          modelFile: extractModelFileName(targetEntry.url),
          rtf: 0,
          wasmVariant: state.wasmVariant,
        },
      })
      return
    }

    const { handle: modelHandle, modelFile } = await ensureActiveModel(state, targetEntry)

    postMessageTyped({ status: 'stage', stage: 'transcribing', progress: 0 })

    const totalSec = audio.length / SAMPLE_RATE
    const startMs = performance.now()

    let langAlloc: { ptr: number; len: number } | null = null
    let errAlloc: { ptr: number; len: number } | null = null
    let fileHandle = 0
    let fileNewWasmTrapped = false
    try {
      langAlloc = allocTinyAsrCString(ex, targetLang)
      errAlloc = allocTinyAsrErrBuf(ex)
      fileHandle = ex.tinyasr_file_new(
        modelHandle,
        langAlloc.ptr,
        beam,
        errAlloc.ptr,
        errAlloc.len
      )
      if (fileHandle === 0) {
        const reason = readCString(ex, errAlloc.ptr)
        throw new TinyAsrWorkerError(
          'transcription-failed',
          reason || `tinyasr_file_new failed for language "${targetLang}"`
        )
      }
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        fileNewWasmTrapped = true
      }
      throw error
    } finally {
      if (!fileNewWasmTrapped) {
        if (langAlloc) {
          freeTinyAsr(ex, langAlloc.ptr, langAlloc.len)
        }
        if (errAlloc) {
          freeTinyAsr(ex, errAlloc.ptr, errAlloc.len)
        }
      }
    }

    const words: TinyAsrWord[] = []
    const chunkCapacity = Math.min(PUSH_CHUNK_SAMPLES, audio.length)
    const pcmByteLen = Math.max(4, chunkCapacity * 4)
    let pcmPtr = 0
    let canonicalLang = targetLang
    let fileLoopWasmTrapped = false

    const drainNextPieces = () => {
      while (true) {
        // Borrowed Rust pointer — NEVER free; read immediately before next FFI call
        const jsonPtr = ex.tinyasr_file_next(fileHandle)
        if (jsonPtr === 0) {
          break
        }
        const jsonStr = readCString(ex, jsonPtr)
        if (!jsonStr) {
          continue
        }
        const parsed = JSON.parse(jsonStr) as unknown
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && typeof item === 'object' && typeof (item as TinyAsrWord).text === 'string') {
              const rawWord = item as TinyAsrWord
              words.push({
                text: rawWord.text,
                start: typeof rawWord.start === 'number' && Number.isFinite(rawWord.start) ? rawWord.start : 0,
                end: typeof rawWord.end === 'number' && Number.isFinite(rawWord.end) ? rawWord.end : 0,
                ...(rawWord.join ? { join: true } : {}),
              })
            }
          }
        }
      }
    }

    try {
      pcmPtr = ex.tinyasr_alloc(pcmByteLen)
      if (pcmPtr === 0) {
        throw new TinyAsrWorkerError('transcription-failed', 'tinyasr_alloc returned NULL for PCM buffer')
      }

      const trimmedPrompt = request.prompt?.trim()
      if (trimmedPrompt) {
        const promptAlloc = allocTinyAsrCString(ex, trimmedPrompt)
        let promptWasmTrapped = false
        try {
          // Pass prompt in description slot with default score (score <= 0 -> 1.3); effective when beam > 1
          ex.tinyasr_file_set_context(fileHandle, 0, promptAlloc.ptr, 0, 0)
        } catch (error) {
          if (error instanceof WebAssembly.RuntimeError) {
            promptWasmTrapped = true
          }
          throw error
        } finally {
          if (!promptWasmTrapped) {
            freeTinyAsr(ex, promptAlloc.ptr, promptAlloc.len)
          }
        }
      }

      for (let offset = 0; offset < audio.length; offset += PUSH_CHUNK_SAMPLES) {
        const end = Math.min(offset + PUSH_CHUNK_SAMPLES, audio.length)
        const chunk = audio.subarray(offset, end)
        // Re-wrap Float32Array view on current memory.buffer every chunk
        new Float32Array(ex.memory.buffer, pcmPtr, chunk.length).set(chunk)
        ex.tinyasr_file_push(fileHandle, pcmPtr, chunk.length)
        drainNextPieces()

        // Progress MUST use tinyasr_file_position(f) / totalSec (NOT tinyasr_file_progress)
        const positionSec = Math.max(0, ex.tinyasr_file_position(fileHandle))
        const progress = totalSec > 0 ? Math.min(0.99, Math.max(0, positionSec / totalSec)) : 0
        postMessageTyped({
          status: 'progress',
          progress,
          positionSec,
          durationSec: totalSec,
        })
      }

      ex.tinyasr_file_finish(fileHandle)
      drainNextPieces()

      // Borrowed pointer owned by Models — NEVER free
      const langFromFile = readCString(ex, ex.tinyasr_file_lang(fileHandle))
      if (langFromFile) {
        canonicalLang = langFromFile
      }
    } catch (error) {
      if (error instanceof WebAssembly.RuntimeError) {
        fileLoopWasmTrapped = true
      }
      throw error
    } finally {
      if (!fileLoopWasmTrapped) {
        freeTinyAsr(ex, pcmPtr, pcmByteLen)
        // ALWAYS free CFile before any future tinyasr_free(m)
        ex.tinyasr_file_free(fileHandle)
      }
    }

    const elapsedSec = Math.max(0, (performance.now() - startMs) / 1000)
    const rtf = totalSec > 0 ? Number((elapsedSec / totalSec).toFixed(3)) : 0

    postMessageTyped({
      status: 'progress',
      progress: 1,
      positionSec: totalSec,
      durationSec: totalSec,
    })

    postMessageTyped({
      status: 'complete',
      data: {
        words,
        language: canonicalLang,
        modelFile,
        rtf,
        wasmVariant: state.wasmVariant,
      },
    })
  } catch (error) {
    if (error instanceof WebAssembly.RuntimeError) {
      console.error('TinyASR WebAssembly.RuntimeError; resetting WASM state:', error)
      resetWasmState()
    } else {
      console.error('TinyASR worker error:', error)
    }
    const code: TinyAsrWorkerErrorCode =
      error instanceof TinyAsrWorkerError ? error.code : 'transcription-failed'
    const message = error instanceof Error ? error.message : 'TinyASR transcription failed'
    postMessageTyped({
      status: 'error',
      data: { code, message },
    })
  } finally {
    activeJobId = undefined
  }
}

ctx.addEventListener('message', (event: MessageEvent<TinyAsrTranscribeRequest>) => {
  const request = event.data
  if (!request || !(request.audio instanceof Float32Array)) {
    return
  }

  jobQueue = jobQueue.then(() => runTranscription(request))
})

export {}
