import type { Language } from '../store/transcription-store'

export const TINYASR_CACHE_NAME = 'tinyasr-models-v10'
export const TINYASR_MIN_LID_CONFIDENCE = 0.4
export const TINYASR_HF_BASE_URL = 'https://huggingface.co/'
export const TINYASR_FALLBACK_MIRROR_HOSTS: readonly string[] = [
  'https://aifasthub.com/',
  'https://hf-mirror.com/',
]

const TINYASR_MODELS_BASE_URL =
  'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/'

export interface TinyAsrModelEntry {
  languages: readonly string[]
  url: string
  version: number
  sizeBytes: number
}

export interface TinyAsrWord {
  text: string
  start: number
  end: number
  join?: boolean
}

export interface TinyAsrSegment {
  id: number
  start: number
  end: number
  text: string
}

export interface TinyAsrModelDisplayInfo {
  tinyasrCode: string
  fileName: string
  url: string
  sizeBytes: number
  sizeMiB: number
}

export interface GroupSegmentsOptions {
  pauseGapSec?: number
  maxDurationSec?: number
  maxChars?: number
}

const makeModelEntry = (
  languages: readonly string[],
  fileName: string,
  version: number,
  sizeBytes: number
): TinyAsrModelEntry => ({
  languages,
  url: `${TINYASR_MODELS_BASE_URL}${fileName}`,
  version,
  sizeBytes,
})

/**
 * Complete v10 model registry from TelegramMessenger/TinyASR/resolve/main/models.json
 * (3 helper models + 37 speech packs = 40 entries), with verified Hugging Face gzipped sizes.
 */
export const TINYASR_MODELS_V10: readonly TinyAsrModelEntry[] = [
  // Helpers (3)
  makeModelEntry(['tinylid'], 'tinylid.bin.gz', 10, 3877996),
  makeModelEntry(['tinypar'], 'tinypar.tpar.gz', 10, 714826),
  makeModelEntry(['silero-vad'], 'silero_vad.onnx.gz', 10, 1936861),

  // Speech packs (37)
  makeModelEntry(['en', 'ru', 'uk'], 'en-ru-uk.tzf.gz', 10, 33400935),
  makeModelEntry(['es', 'it', 'pt'], 'en-es-it-pt.tzf.gz', 10, 32201841),
  makeModelEntry(['fr', 'de'], 'fr-de.tzf.gz', 10, 32274593),
  makeModelEntry(['pl', 'cs', 'sk'], 'pl-cs-sk.tzf.gz', 10, 31813763),
  makeModelEntry(
    ['nl', 'sv', 'no-Bokmål', 'no-Nynorsk', 'da', 'is', 'af'],
    'nl-sv-no-da-is-af.tzf.gz',
    10,
    38278216
  ),
  makeModelEntry(['ro', 'sq'], 'ro-sq.tzf.gz', 10, 36809390),
  makeModelEntry(['hu', 'fi', 'et'], 'hu-fi-et.tzf.gz', 10, 37774766),
  makeModelEntry(['el'], 'el.tzf.gz', 10, 35845004),
  makeModelEntry(
    ['bg', 'sr', 'sr-Latn', 'hr', 'bs', 'sl', 'mk'],
    'bg-sr-hr-bs-sl-mk.tzf.gz',
    10,
    36792910
  ),
  makeModelEntry(['be'], 'be.tzf.gz', 10, 36771925),
  makeModelEntry(['lt', 'lv'], 'lt-lv.tzf.gz', 10, 36807639),
  makeModelEntry(['hi', 'hi-Deva', 'mr', 'mr-Deva', 'ur'], 'hi-mr-ur.tzf.gz', 10, 31845582),
  makeModelEntry(['bn'], 'bn.tzf.gz', 10, 35834382),
  makeModelEntry(['gu', 'pa', 'si', 'or', 'as'], 'gu-bn-pa-si-or-as.tzf.gz', 10, 38290793),
  makeModelEntry(['ta', 'te', 'kn', 'ml'], 'ta-te-kn-ml.tzf.gz', 10, 38749394),
  makeModelEntry(['zh-Hans', 'zh-Hant'], 'zh.tzf.gz', 10, 37248428),
  makeModelEntry(['ja', 'ja-Hira', 'ja-Kana'], 'ja.tzf.gz', 10, 38764152),
  makeModelEntry(['yue'], 'yue.tzf.gz', 10, 39728127),
  makeModelEntry(['ko'], 'ko.tzf.gz', 10, 37771646),
  makeModelEntry(
    [
      'ar',
      'ar-EG',
      'ar-Levantine',
      'ar-Gulf',
      'ar-IQ',
      'ar-MA',
      'ar-DZ',
      'ar-TN',
      'ar-LY',
      'ar-SD',
      'ar-YE',
      'ar-MR',
    ],
    'ar.tzf.gz',
    10,
    31288180
  ),
  makeModelEntry(['fa'], 'fa.tzf.gz', 10, 35815690),
  makeModelEntry(['am'], 'am.tzf.gz', 10, 36730123),
  makeModelEntry(['ku-Kurmanji', 'ku-Sorani'], 'ku.tzf.gz', 10, 36787158),
  makeModelEntry(['he'], 'he.tzf.gz', 10, 37799563),
  makeModelEntry(['id', 'ms'], 'id-ms.tzf.gz', 10, 31307736),
  makeModelEntry(['vi'], 'vi.tzf.gz', 10, 36794068),
  makeModelEntry(['th', 'lo'], 'th-lo.tzf.gz', 10, 36804870),
  makeModelEntry(['my'], 'my.tzf.gz', 10, 35838550),
  makeModelEntry(['km'], 'en-km.tzf.gz', 10, 30127841),
  makeModelEntry(['tr', 'az'], 'tr-az.tzf.gz', 10, 31313496),
  makeModelEntry(['uz-Latn', 'uz-Latin-Russian', 'uz-Cyrl'], 'uz.tzf.gz', 10, 34192838),
  makeModelEntry(['kk', 'ky'], 'kk-ky.tzf.gz', 10, 37766858),
  makeModelEntry(['tg'], 'tg.tzf.gz', 10, 36742394),
  makeModelEntry(['tk'], 'tk.tzf.gz', 10, 36778359),
  makeModelEntry(['mn'], 'mn.tzf.gz', 10, 36715471),
  makeModelEntry(['tt', 'ba'], 'tt-ba.tzf.gz', 10, 37754681),
  makeModelEntry(['ka', 'hy'], 'ka-hy.tzf.gz', 10, 36813389),
]

export function normalizeTinyAsrCode(code: string): string {
  return code.trim().toLowerCase().replace(/_/g, '-')
}

/**
 * Upstream TinyASR model resolution rules (INTEGRATION.md §2):
 * - Ignore entries with version > libVersion
 * - Compare language codes case-insensitively with '_' normalized to '-'
 * - Highest compatible version wins per language code; first entry wins ties
 */
export function resolveModels(
  entries: readonly TinyAsrModelEntry[],
  libVersion: number
): Map<string, TinyAsrModelEntry> {
  const best = new Map<string, TinyAsrModelEntry>()
  if (!Number.isFinite(libVersion)) {
    return best
  }

  for (const entry of entries) {
    if (!Number.isFinite(entry.version) || entry.version > libVersion) {
      continue
    }

    for (const rawCode of entry.languages) {
      const key = normalizeTinyAsrCode(rawCode)
      if (!key) {
        continue
      }

      const existing = best.get(key)
      if (!existing || entry.version > existing.version) {
        best.set(key, entry)
      }
    }
  }

  return best
}

const RESOLVED_V10_MODELS = resolveModels(TINYASR_MODELS_V10, 10)

export const APP_TO_TINYASR_LANG: Record<Exclude<Language, 'auto'>, string> = {
  'zh-cn': 'zh-Hans',
  'zh-tw': 'zh-Hant',
  zh: 'zh-Hans',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  es: 'es',
  ru: 'ru',
  it: 'it',
  pt: 'pt',
  nl: 'nl',
  pl: 'pl',
  tr: 'tr',
  ar: 'ar',
  th: 'th',
  vi: 'vi',
  hi: 'hi',
}

/**
 * Comma-separated (no spaces) 17-language candidate list for tinylid_detect:
 * exactly one script variant per spoken base language.
 */
export const TINYLID_CANDIDATES =
  'zh-Hans,en,ja,ko,fr,de,es,ru,it,pt,nl,pl,tr,ar,th,vi,hi'

export function appLanguageToTinyasrCode(language: Language): string | null {
  if (language === 'auto') {
    return null
  }
  return APP_TO_TINYASR_LANG[language] ?? null
}

export function getAutoFallbackLanguage(uiLocale?: string): string {
  if (!uiLocale) {
    return 'en'
  }
  const normalized = normalizeTinyAsrCode(uiLocale)
  if (
    normalized === 'zh-tw' ||
    normalized.startsWith('zh-tw-') ||
    normalized === 'zh-hk' ||
    normalized.startsWith('zh-hk-') ||
    normalized === 'zh-mo' ||
    normalized.startsWith('zh-mo-') ||
    normalized === 'zh-hant' ||
    normalized.startsWith('zh-hant-')
  ) {
    return 'zh-Hant'
  }
  if (normalized === 'zh' || normalized.startsWith('zh-')) {
    return 'zh-Hans'
  }
  return 'en'
}

export function tinyasrLangToAppLanguage(code: string): string {
  const normalized = normalizeTinyAsrCode(code)
  if (normalized === 'zh-hans' || normalized === 'zh') {
    return 'zh-cn'
  }
  if (normalized === 'zh-hant') {
    return 'zh-tw'
  }
  return normalized
}

export function rewriteModelUrlForHost(modelUrl: string, host: string): string {
  const trimmedHost = host.trim()
  if (!trimmedHost) {
    return modelUrl
  }

  let modelPath: string
  let modelSearch: string
  let modelHash: string

  try {
    const parsedModel = new URL(modelUrl)
    modelPath = parsedModel.pathname.replace(/^\/+/, '')
    modelSearch = parsedModel.search
    modelHash = parsedModel.hash
  } catch {
    return modelUrl
  }

  try {
    const parsedHost = new URL(trimmedHost)
    if (parsedHost.protocol === 'http:' || parsedHost.protocol === 'https:') {
      const basePath = parsedHost.pathname.replace(/\/+$/, '')
      const joinedPath = `${basePath}/${modelPath}`
      const combinedSearch =
        parsedHost.search && modelSearch
          ? `${parsedHost.search}&${modelSearch.slice(1)}`
          : parsedHost.search || modelSearch
      const combinedHash = modelHash || parsedHost.hash
      return `${parsedHost.origin}${joinedPath}${combinedSearch}${combinedHash}`
    }
  } catch {
    // Fall through to relative/non-standard host handling
  }

  const normalizedHost = `${trimmedHost.replace(/\/+$/, '')}/`
  return `${normalizedHost}${modelPath}${modelSearch}${modelHash}`
}

export function extractModelFileName(modelUrl: string): string {
  const withoutQuery = modelUrl.split(/[?#]/)[0]
  const segments = withoutQuery.split('/')
  return segments[segments.length - 1] || modelUrl
}

export function getTinyAsrModelDisplayInfo(language: Language): TinyAsrModelDisplayInfo | null {
  const tinyasrCode = appLanguageToTinyasrCode(language)
  if (!tinyasrCode) {
    return null
  }

  const entry = RESOLVED_V10_MODELS.get(normalizeTinyAsrCode(tinyasrCode))
  if (!entry) {
    return null
  }

  return {
    tinyasrCode,
    fileName: extractModelFileName(entry.url),
    url: entry.url,
    sizeBytes: entry.sizeBytes,
    sizeMiB: Number((entry.sizeBytes / (1024 * 1024)).toFixed(1)),
  }
}

export function isNewlineBreakToken(word: Pick<TinyAsrWord, 'text'>): boolean {
  return /^\n+$/.test(word.text)
}

export function filterSpokenTinyAsrWords(words: readonly TinyAsrWord[]): TinyAsrWord[] {
  return words.filter(
    (word) =>
      Boolean(word) &&
      typeof word.text === 'string' &&
      !isNewlineBreakToken(word) &&
      word.text.trim().length > 0
  )
}

export function formatTinyAsrText(words: readonly TinyAsrWord[]): string {
  let output = ''
  let prevWasNewline = false

  for (const word of words) {
    if (!word || typeof word.text !== 'string' || word.text.length === 0) {
      continue
    }

    if (isNewlineBreakToken(word)) {
      if (output.length === 0) {
        continue
      }
      if (!prevWasNewline) {
        output += word.text
        prevWasNewline = true
      } else if (word.text.length > 1 && !output.endsWith('\n\n')) {
        output += '\n'
      }
      continue
    }

    if (word.text.trim().length === 0) {
      continue
    }

    const needsSpace = output.length > 0 && !word.join && !prevWasNewline
    if (needsSpace) {
      output += ' '
    }
    output += word.text
    prevWasNewline = false
  }

  return output.trim()
}

const DEFAULT_PAUSE_GAP_SEC = 0.8
const DEFAULT_MAX_DURATION_SEC = 7.0
const DEFAULT_MAX_CHARS = 84
const FLOAT_EPSILON = 1e-9

const SENTENCE_END_RE = /[。！？.!?…؟।॥។]["'»”」』）)\]]*$/
const STANDALONE_PUNCT_RE = /^[，。！？、；：,.!?;:…؟।॥។"'»”」』）)\]]+$/

const clampNonNegative = (value: number): number =>
  Number.isFinite(value) && value > 0 ? value : 0

export function groupTinyAsrWordsToSegments(
  words: readonly TinyAsrWord[],
  options?: GroupSegmentsOptions
): TinyAsrSegment[] {
  const pauseGapSec = options?.pauseGapSec ?? DEFAULT_PAUSE_GAP_SEC
  const maxDurationSec = options?.maxDurationSec ?? DEFAULT_MAX_DURATION_SEC
  const maxChars = options?.maxChars ?? DEFAULT_MAX_CHARS

  const segments: TinyAsrSegment[] = []
  let currentWords: TinyAsrWord[] = []
  let currentText = ''

  const flush = () => {
    if (currentWords.length === 0) {
      return
    }
    const text = formatTinyAsrText(currentWords).replace(/\s*[\r\n]+\s*/g, ' ').trim()
    if (text.length > 0) {
      const start = currentWords[0].start
      const end = currentWords.reduce((max, w) => Math.max(max, w.end), start)
      segments.push({
        id: segments.length + 1,
        start,
        end,
        text,
      })
    }
    currentWords = []
    currentText = ''
  }

  for (const rawWord of words) {
    if (!rawWord || typeof rawWord.text !== 'string' || rawWord.text.length === 0) {
      continue
    }

    if (isNewlineBreakToken(rawWord)) {
      flush()
      continue
    }

    if (rawWord.text.trim().length === 0) {
      continue
    }

    const start = clampNonNegative(rawWord.start)
    const end = Math.max(start, clampNonNegative(rawWord.end))
    const normalizedWord: TinyAsrWord = {
      text: rawWord.text,
      start,
      end,
      ...(rawWord.join ? { join: true } : {}),
    }

    const isTrailingPunct =
      Boolean(normalizedWord.join) && STANDALONE_PUNCT_RE.test(normalizedWord.text)

    if (currentWords.length > 0 && !isTrailingPunct) {
      const prevWord = currentWords[currentWords.length - 1]
      const gap = start - prevWord.end
      if (gap + FLOAT_EPSILON >= pauseGapSec) {
        flush()
      } else {
        const candidateJoin = !normalizedWord.join ? ' ' : ''
        const candidateTextLength = currentText.length + candidateJoin.length + normalizedWord.text.length
        const candidateDuration = end - currentWords[0].start
        if (candidateDuration > maxDurationSec + FLOAT_EPSILON || candidateTextLength > maxChars) {
          flush()
        }
      }
    }

    if (currentWords.length > 0 && !normalizedWord.join) {
      currentText += ' '
    }
    currentText += normalizedWord.text
    currentWords.push(normalizedWord)

    if (SENTENCE_END_RE.test(currentText.trimEnd())) {
      flush()
    }
  }

  flush()
  return segments
}
