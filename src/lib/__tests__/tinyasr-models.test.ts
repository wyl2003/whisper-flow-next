import test from 'node:test'
import assert from 'node:assert/strict'
import type { Language } from '../../store/transcription-store'
import { generateSRT, generateVTT } from '../format-transcription'
import {
  APP_TO_TINYASR_LANG,
  TINYASR_CACHE_NAME,
  TINYASR_FALLBACK_MIRROR_HOSTS,
  TINYASR_HF_BASE_URL,
  TINYASR_MIN_LID_CONFIDENCE,
  TINYASR_MODELS_V10,
  TINYLID_CANDIDATES,
  appLanguageToTinyasrCode,
  extractModelFileName,
  filterSpokenTinyAsrWords,
  formatTinyAsrText,
  getAutoFallbackLanguage,
  getTinyAsrModelDisplayInfo,
  groupTinyAsrWordsToSegments,
  isNewlineBreakToken,
  normalizeTinyAsrCode,
  resolveModels,
  rewriteModelUrlForHost,
  tinyasrLangToAppLanguage,
  type TinyAsrModelEntry,
  type TinyAsrWord,
} from '../tinyasr-models'

test('constants and v10 registry contain all 40 upstream entries with valid sizes', () => {
  assert.equal(TINYASR_CACHE_NAME, 'tinyasr-models-v10')
  assert.equal(TINYASR_MIN_LID_CONFIDENCE, 0.4)
  assert.equal(TINYASR_HF_BASE_URL, 'https://huggingface.co/')
  assert.deepEqual(TINYASR_FALLBACK_MIRROR_HOSTS, [
    'https://aifasthub.com/',
    'https://hf-mirror.com/',
  ])

  assert.equal(TINYASR_MODELS_V10.length, 40)
  for (const entry of TINYASR_MODELS_V10) {
    assert.equal(entry.version, 10)
    assert.ok(entry.languages.length > 0)
    assert.ok(entry.url.startsWith('https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/'))
    assert.ok(entry.sizeBytes > 0)
  }

  const resolved = resolveModels(TINYASR_MODELS_V10, 10)
  assert.equal(resolved.get('silero-vad')?.sizeBytes, 1936861)
  assert.equal(resolved.get('tinylid')?.sizeBytes, 3877996)
  assert.equal(resolved.get('tinypar')?.sizeBytes, 714826)
  assert.equal(resolved.get('zh-hans')?.sizeBytes, 37248428)
  assert.equal(resolved.get('zh-hant')?.sizeBytes, 37248428)
  assert.equal(resolved.get('en')?.url.endsWith('/en-ru-uk.tzf.gz'), true)
})

test('resolveModels obeys upstream version filtering, tie-breaking, and code normalization', () => {
  const sample: TinyAsrModelEntry[] = [
    { languages: ['en', 'zh_Hans'], url: 'https://example.com/v9-first.tzf.gz', version: 9, sizeBytes: 100 },
    { languages: ['EN'], url: 'https://example.com/v10-first.tzf.gz', version: 10, sizeBytes: 200 },
    { languages: ['en'], url: 'https://example.com/v10-second.tzf.gz', version: 10, sizeBytes: 250 },
    { languages: ['en', 'zh-hans'], url: 'https://example.com/v11-future.tzf.gz', version: 11, sizeBytes: 300 },
    { languages: ['sr_Latn'], url: 'https://example.com/sr-v10.tzf.gz', version: 10, sizeBytes: 400 },
  ]

  const v10 = resolveModels(sample, 10)
  // Highest compatible version wins over v9; v11 future version is ignored
  assert.equal(v10.get('en')?.url, 'https://example.com/v10-first.tzf.gz')
  // First entry wins ties at equal version
  assert.notEqual(v10.get('en')?.url, 'https://example.com/v10-second.tzf.gz')
  // Case-insensitive and '_' normalized to '-'
  assert.equal(v10.get('zh-hans')?.url, 'https://example.com/v9-first.tzf.gz')
  assert.equal(v10.get('sr-latn')?.url, 'https://example.com/sr-v10.tzf.gz')

  const v9 = resolveModels(sample, 9)
  assert.equal(v9.get('en')?.url, 'https://example.com/v9-first.tzf.gz')
  assert.equal(v9.get('sr-latn'), undefined)

  const v11 = resolveModels(sample, 11)
  assert.equal(v11.get('en')?.url, 'https://example.com/v11-future.tzf.gz')
  assert.equal(v11.get('zh-hans')?.url, 'https://example.com/v11-future.tzf.gz')
})

test('all 19 explicit app languages map to valid v10 packs and TINYLID_CANDIDATES has 17 unique base languages', () => {
  const allExplicitLanguages: Array<Exclude<Language, 'auto'>> = [
    'zh-cn',
    'zh-tw',
    'zh',
    'en',
    'ja',
    'ko',
    'fr',
    'de',
    'es',
    'ru',
    'it',
    'pt',
    'nl',
    'pl',
    'tr',
    'ar',
    'th',
    'vi',
    'hi',
  ]

  assert.equal(Object.keys(APP_TO_TINYASR_LANG).length, 19)
  assert.equal(appLanguageToTinyasrCode('auto'), null)
  assert.equal(appLanguageToTinyasrCode('zh-cn'), 'zh-Hans')
  assert.equal(appLanguageToTinyasrCode('zh-tw'), 'zh-Hant')
  assert.equal(appLanguageToTinyasrCode('zh'), 'zh-Hans')

  const resolved = resolveModels(TINYASR_MODELS_V10, 10)
  for (const lang of allExplicitLanguages) {
    const code = appLanguageToTinyasrCode(lang)
    assert.ok(code, `Expected TinyASR code for ${lang}`)
    const entry = resolved.get(normalizeTinyAsrCode(code))
    assert.ok(entry, `Expected v10 model entry for ${lang} -> ${code}`)

    const info = getTinyAsrModelDisplayInfo(lang)
    assert.ok(info, `Expected display info for ${lang}`)
    assert.equal(info.tinyasrCode, code)
    assert.equal(info.sizeBytes, entry.sizeBytes)
    assert.ok(info.sizeMiB > 25 && info.sizeMiB < 45)
  }

  assert.equal(getTinyAsrModelDisplayInfo('auto'), null)

  // Verify TINYLID_CANDIDATES format: comma-separated, no spaces, 17 unique base languages
  assert.equal(TINYLID_CANDIDATES.includes(' '), false)
  const candidates = TINYLID_CANDIDATES.split(',')
  assert.equal(candidates.length, 17)
  const baseLangs = new Set(candidates.map((c) => c.split('-')[0].toLowerCase()))
  assert.equal(baseLangs.size, 17)
  assert.equal(candidates[0], 'zh-Hans')
})

test('language fallback and reverse mapping handle zh-Hans / zh-Hant and locales', () => {
  assert.equal(getAutoFallbackLanguage('zh'), 'zh-Hans')
  assert.equal(getAutoFallbackLanguage('zh-CN'), 'zh-Hans')
  assert.equal(getAutoFallbackLanguage('zh-TW'), 'zh-Hant')
  assert.equal(getAutoFallbackLanguage('zh_Hant'), 'zh-Hant')
  assert.equal(getAutoFallbackLanguage('en'), 'en')
  assert.equal(getAutoFallbackLanguage(undefined), 'en')

  assert.equal(tinyasrLangToAppLanguage('zh-Hans'), 'zh-cn')
  assert.equal(tinyasrLangToAppLanguage('ZH_HANS'), 'zh-cn')
  assert.equal(tinyasrLangToAppLanguage('zh-Hant'), 'zh-tw')
  assert.equal(tinyasrLangToAppLanguage('zh'), 'zh-cn')
  assert.equal(tinyasrLangToAppLanguage('EN'), 'en')
  assert.equal(tinyasrLangToAppLanguage('ja'), 'ja')
})

test('rewriteModelUrlForHost rewrites HF origin to mirror host cleanly', () => {
  const url = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  assert.equal(
    rewriteModelUrlForHost(url, 'https://hf-mirror.com'),
    'https://hf-mirror.com/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  )
  assert.equal(
    rewriteModelUrlForHost(url, 'https://aifasthub.com/'),
    'https://aifasthub.com/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  )
  assert.equal(
    rewriteModelUrlForHost(url, 'https://mirror.example.org/hf'),
    'https://mirror.example.org/hf/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  )
  assert.equal(rewriteModelUrlForHost(url, '   '), url)
})

test('formatTinyAsrText joins English, CJK char units, Khmer, and tinypar paragraph breaks properly', () => {
  assert.equal(formatTinyAsrText([]), '')

  // English words + punctuation
  const enWords: TinyAsrWord[] = [
    { text: 'Hello,', start: 0.0, end: 0.4 },
    { text: 'world.', start: 0.4, end: 0.9 },
  ]
  assert.equal(formatTinyAsrText(enWords), 'Hello, world.')

  // Chinese Units::Char with join: true
  const zhWords: TinyAsrWord[] = [
    { text: '你', start: 0.0, end: 0.2 },
    { text: '好', start: 0.2, end: 0.4, join: true },
    { text: '，', start: 0.4, end: 0.45, join: true },
    { text: '世', start: 0.5, end: 0.7, join: true },
    { text: '界', start: 0.7, end: 0.9, join: true },
    { text: '！', start: 0.9, end: 1.0, join: true },
  ]
  assert.equal(formatTinyAsrText(zhWords), '你好，世界！')

  // Paragraph breaks from tinypar (leading/trailing newlines suppressed, no space after newline)
  const paraWords: TinyAsrWord[] = [
    { text: '\n\n', start: 0, end: 0, join: true },
    { text: 'First', start: 0.1, end: 0.4 },
    { text: 'sentence.', start: 0.4, end: 0.9 },
    { text: '\n\n', start: 1.0, end: 1.0, join: true },
    { text: 'Second', start: 1.0, end: 1.3 },
    { text: 'paragraph.', start: 1.3, end: 1.8 },
    { text: '\n', start: 1.9, end: 1.9, join: true },
  ]
  assert.equal(formatTinyAsrText(paraWords), 'First sentence.\n\nSecond paragraph.')

  // Filter spoken words excludes newline tokens
  assert.equal(isNewlineBreakToken({ text: '\n' }), true)
  assert.equal(isNewlineBreakToken({ text: '\n\n' }), true)
  assert.equal(isNewlineBreakToken({ text: 'word' }), false)
  assert.equal(filterSpokenTinyAsrWords(paraWords).length, 4)
})

test('groupTinyAsrWordsToSegments splits on newlines, multilingual punctuation, pauses, and max thresholds', () => {
  assert.deepEqual(groupTinyAsrWordsToSegments([]), [])

  // 1. Newline break tokens split segments and are NOT embedded in segment text
  const withNewline: TinyAsrWord[] = [
    { text: 'Hello', start: 0.0, end: 0.4 },
    { text: 'there', start: 0.4, end: 0.8 },
    { text: '\n\n', start: 0.8, end: 0.8, join: true },
    { text: 'Next', start: 0.9, end: 1.2, join: true },
    { text: 'line', start: 1.2, end: 1.6 },
  ]
  const nlSegs = groupTinyAsrWordsToSegments(withNewline)
  assert.equal(nlSegs.length, 2)
  assert.deepEqual(nlSegs[0], { id: 1, start: 0.0, end: 0.8, text: 'Hello there' })
  assert.deepEqual(nlSegs[1], { id: 2, start: 0.9, end: 1.6, text: 'Next line' })
  assert.equal(nlSegs.some((s) => s.text.includes('\n')), false)

  // 2. Multilingual sentence punctuation (Chinese, English, Arabic, Devanagari)
  const multiPunct: TinyAsrWord[] = [
    { text: '你好', start: 0.0, end: 0.5 },
    { text: '。', start: 0.5, end: 0.6, join: true },
    { text: 'Really?', start: 0.7, end: 1.1 },
    { text: 'مرحبا؟', start: 1.2, end: 1.7 },
    { text: 'नमस्ते।', start: 1.8, end: 2.3 },
  ]
  const punctSegs = groupTinyAsrWordsToSegments(multiPunct)
  assert.equal(punctSegs.length, 4)
  assert.equal(punctSegs[0].text, '你好。')
  assert.equal(punctSegs[1].text, 'Really?')
  assert.equal(punctSegs[2].text, 'مرحبا؟')
  assert.equal(punctSegs[3].text, 'नमस्ते।')
  assert.deepEqual(
    punctSegs.map((s) => s.id),
    [1, 2, 3, 4]
  )

  // 3. Pause gap >= 0.8s splits segments
  const pauseWords: TinyAsrWord[] = [
    { text: 'Part', start: 0.0, end: 0.4 },
    { text: 'one', start: 0.4, end: 0.8 },
    { text: 'Part', start: 1.6, end: 2.0 },
    { text: 'two', start: 2.0, end: 2.4 },
  ]
  const pauseSegs = groupTinyAsrWordsToSegments(pauseWords, { pauseGapSec: 0.8 })
  assert.equal(pauseSegs.length, 2)
  assert.equal(pauseSegs[0].text, 'Part one')
  assert.equal(pauseSegs[1].text, 'Part two')

  // 4. Max duration and max chars thresholds
  const longWords: TinyAsrWord[] = [
    { text: 'alpha', start: 0.0, end: 2.0 },
    { text: 'beta', start: 2.0, end: 4.0 },
    { text: 'gamma', start: 4.0, end: 6.5 },
    { text: 'delta', start: 6.5, end: 8.0 },
  ]
  const durSegs = groupTinyAsrWordsToSegments(longWords, { maxDurationSec: 5.0, maxChars: 100 })
  assert.equal(durSegs.length, 2)
  assert.equal(durSegs[0].text, 'alpha beta')
  assert.equal(durSegs[1].text, 'gamma delta')

  const charSegs = groupTinyAsrWordsToSegments(longWords, { maxDurationSec: 30, maxChars: 10 })
  assert.equal(charSegs.length, 3)
  assert.equal(charSegs[0].text, 'alpha beta')
  assert.equal(charSegs[1].text, 'gamma')
  assert.equal(charSegs[2].text, 'delta')

  // 5. Clamping negative / inverted / NaN timestamps guarantees 0 <= start <= end
  const weirdTimes: TinyAsrWord[] = [
    { text: 'Start', start: -0.5, end: -0.1 },
    { text: 'End', start: Number.NaN, end: 0.2 },
    { text: 'Inverted.', start: 2.5, end: 1.2 },
  ]
  const clampedSegs = groupTinyAsrWordsToSegments(weirdTimes, { pauseGapSec: 10 })
  assert.equal(clampedSegs.length, 1)
  assert.equal(clampedSegs[0].id, 1)
  assert.equal(clampedSegs[0].start, 0)
  assert.equal(clampedSegs[0].end, 2.5)
  assert.ok(clampedSegs[0].end >= clampedSegs[0].start)
})

test('extractModelFileName and SRT/VTT generation handle query params and negative/NaN timestamps', () => {
  assert.equal(
    extractModelFileName('https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz?download=true'),
    'zh.tzf.gz'
  )

  const srt = generateSRT([
    { id: 1, start: -1.5, end: Number.NaN, text: '  Hello world.  ' },
    { id: 2, start: 65.25, end: 3661.5, text: 'Second cue.' },
  ])
  assert.ok(srt.includes('00:00:00,000 --> 00:00:00,000'))
  assert.ok(srt.includes('00:01:05,250 --> 01:01:01,500'))
  assert.ok(srt.includes('Hello world.'))

  const vtt = generateVTT([{ id: 1, start: -0.2, end: 1.5, text: 'Cue text' }])
  assert.ok(vtt.startsWith('WEBVTT\n\n'))
  assert.ok(vtt.includes('00:00:00.000 --> 00:00:01.500'))
})

test('groupTinyAsrWordsToSegments splits 100% of exact 0.80s pauses on 40ms grid and respects exact 7.00s maxDuration', () => {
  // Exact 0.80s pause on TinyASR 40ms frame grid (e.g. 0.40 -> 1.20 where 1.2 - 0.4 = 0.7999999999999999)
  for (let k = 1; k <= 500; k += 1) {
    const t1 = Number((k * 0.04).toFixed(2))
    const t2 = Number(((k + 20) * 0.04).toFixed(2))
    const segs = groupTinyAsrWordsToSegments([
      { text: 'First', start: Number(Math.max(0, t1 - 0.2).toFixed(2)), end: t1 },
      { text: 'Second', start: t2, end: Number((t2 + 0.2).toFixed(2)) },
    ])
    assert.equal(segs.length, 2, `Expected 0.80s pause at ${t1} -> ${t2} to split`)
  }

  // Gap of 0.799s must NOT split
  const subThreshold = groupTinyAsrWordsToSegments([
    { text: 'First', start: 0.0, end: 1.0 },
    { text: 'Second', start: 1.799, end: 2.2 },
  ])
  assert.equal(subThreshold.length, 1)
  assert.equal(subThreshold[0].text, 'First Second')

  // Exact 7.00s segment (0.20 -> 7.20 where 7.2 - 0.2 = 7.000000000000001) must NOT prematurely split
  const exactMaxDur = groupTinyAsrWordsToSegments([
    { text: 'Alpha', start: 0.2, end: 3.6 },
    { text: 'Beta', start: 3.6, end: 7.2 },
  ])
  assert.equal(exactMaxDur.length, 1)
  assert.equal(exactMaxDur[0].start, 0.2)
  assert.equal(exactMaxDur[0].end, 7.2)

  // 7.01s segment MUST split
  const overMaxDur = groupTinyAsrWordsToSegments([
    { text: 'Alpha', start: 0.2, end: 3.6 },
    { text: 'Beta', start: 3.6, end: 7.21 },
  ])
  assert.equal(overMaxDur.length, 2)
})

test('generateSRT and generateVTT enforce end >= start, exact ms rounding, blank-line/CR sanitization, and VTT arrow escaping', () => {
  // Finite start + NaN end must clamp end to start (never 00:00:05,000 --> 00:00:00,000)
  const nanEndSrt = generateSRT([{ id: 1, start: 5.0, end: Number.NaN, text: 'NaN end' }])
  assert.ok(nanEndSrt.includes('00:00:05,000 --> 00:00:05,000'))

  const nanEndVtt = generateVTT([{ id: 1, start: 5.0, end: Number.NaN, text: 'NaN end' }])
  assert.ok(nanEndVtt.includes('00:00:05.000 --> 00:00:05.000'))

  // Inverted end < start must clamp end to start
  const invertedSrt = generateSRT([{ id: 1, start: 5.0, end: 2.0, text: 'Inverted' }])
  assert.ok(invertedSrt.includes('00:00:05,000 --> 00:00:05,000'))

  const invertedVtt = generateVTT([{ id: 1, start: 5.0, end: 2.0, text: 'Inverted' }])
  assert.ok(invertedVtt.includes('00:00:05.000 --> 00:00:05.000'))

  // Embedded \n\n and \r\n\r\n and \r\r must not split cue blocks
  const sanitizedSrt = generateSRT([
    { id: 1, start: 0, end: 2, text: 'Para 1\n\nPara 2\r\n\r\nPara 3\r\rPara 4' },
    { id: 2, start: 2, end: 4, text: 'Next' },
  ])
  assert.equal(sanitizedSrt.includes('\r'), false)
  assert.equal(sanitizedSrt.split('\n\n').length, 2)
  assert.ok(sanitizedSrt.includes('Para 1\nPara 2\nPara 3\nPara 4'))

  // WebVTT must escape '-->' in cue payload and collapse blank lines
  const sanitizedVtt = generateVTT([
    { id: 1, start: 0, end: 2, text: 'A --> B\n\nC --> D\r\nE' },
  ])
  assert.equal(sanitizedVtt.includes('\r'), false)
  assert.ok(sanitizedVtt.includes('A --&gt; B\nC --&gt; D\nE'))
  const vttBodyLines = sanitizedVtt.split('\n').slice(3)
  assert.equal(vttBodyLines.some((line) => line.includes('-->')), false)

  // Math.round avoids -1ms truncation drift across 2-decimal floats (e.g. 2.01 -> 00:00:02,010)
  const roundedSrt = generateSRT([
    { id: 1, start: 2.01, end: 4.02, text: 'Exact rounding' },
  ])
  assert.ok(roundedSrt.includes('00:00:02,010 --> 00:00:04,020'))

  for (let centisec = 0; centisec <= 1000; centisec += 1) {
    const sec = centisec / 100
    const expectedSec = Math.floor(centisec / 100)
    const expectedMs = (centisec % 100) * 10
    const expectedStamp = `00:00:${String(expectedSec).padStart(2, '0')},${String(expectedMs).padStart(3, '0')}`
    const out = generateSRT([{ id: 1, start: sec, end: sec, text: 't' }])
    assert.ok(out.includes(`${expectedStamp} --> ${expectedStamp}`), `Mismatch for ${sec}: ${out}`)
  }
})

test('whitespace-only tokens, NaN libVersion, non-monotonic end, CR stripping, URL edge cases, and 3-subtag zh-Hant fallback', () => {
  // Whitespace-only tokens skipped in formatTinyAsrText and filterSpokenTinyAsrWords
  assert.equal(
    formatTinyAsrText([
      { text: 'Hello', start: 0, end: 0.3 },
      { text: '   ', start: 0.3, end: 0.4 },
      { text: 'world', start: 0.4, end: 0.8 },
    ]),
    'Hello world'
  )
  assert.equal(
    formatTinyAsrText([
      { text: 'Hello', start: 0, end: 0.3 },
      { text: '\n\n', start: 0.3, end: 0.3, join: true },
      { text: '   ', start: 0.3, end: 0.4 },
      { text: 'World', start: 0.4, end: 0.8 },
    ]),
    'Hello\n\nWorld'
  )
  const spoken = filterSpokenTinyAsrWords([
    { text: 'Hello', start: 0, end: 0.3 },
    { text: '   ', start: 0.3, end: 0.4 },
    { text: '\n\n', start: 0.4, end: 0.4, join: true },
    { text: 'world', start: 0.4, end: 0.8 },
  ])
  assert.deepEqual(
    spoken.map((w) => w.text),
    ['Hello', 'world']
  )

  // resolveModels NaN / non-finite libVersion guard
  assert.equal(resolveModels(TINYASR_MODELS_V10, Number.NaN).size, 0)
  assert.equal(resolveModels(TINYASR_MODELS_V10, Number.POSITIVE_INFINITY).size, 0)
  assert.equal(resolveModels(TINYASR_MODELS_V10, Number.NEGATIVE_INFINITY).size, 0)

  // Non-monotonic trailing word end preserves max segment end and strips raw \r
  const nonMono = groupTinyAsrWordsToSegments([
    { text: 'First', start: 2.0, end: 4.0 },
    { text: 'Second', start: Number.NaN, end: 0.5 },
  ])
  assert.equal(nonMono.length, 1)
  assert.equal(nonMono[0].start, 2.0)
  assert.equal(nonMono[0].end, 4.0)
  assert.equal(nonMono[0].text, 'First Second')

  const crStripped = groupTinyAsrWordsToSegments([{ text: 'baz\r\rqux', start: 0, end: 1 }])
  assert.equal(crStripped.length, 1)
  assert.equal(crStripped[0].text, 'baz qux')
  assert.equal(crStripped[0].text.includes('\r'), false)

  // rewriteModelUrlForHost trailing slashes & query string safety
  const hfUrl = 'https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  assert.equal(
    rewriteModelUrlForHost(hfUrl, 'https://proxy.example.com/hf///'),
    'https://proxy.example.com/hf/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  )
  assert.equal(
    rewriteModelUrlForHost(hfUrl, 'https://proxy.example.com/hf?token=1'),
    'https://proxy.example.com/hf/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz?token=1'
  )
  assert.equal(
    rewriteModelUrlForHost(`${hfUrl}?download=true#top`, 'https://proxy.example.com/hf/?token=1'),
    'https://proxy.example.com/hf/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz?token=1&download=true#top'
  )
  assert.equal(
    rewriteModelUrlForHost(hfUrl, '/local-proxy/hf///'),
    '/local-proxy/hf/TelegramMessenger/TinyASR/resolve/main/models/zh.tzf.gz'
  )
  assert.equal(rewriteModelUrlForHost('not-a-url', 'https://hf-mirror.com'), 'not-a-url')

  // 3-subtag BCP-47 Traditional Chinese fallback
  assert.equal(getAutoFallbackLanguage('zh-Hant-TW'), 'zh-Hant')
  assert.equal(getAutoFallbackLanguage('zh-Hant-HK'), 'zh-Hant')
  assert.equal(getAutoFallbackLanguage('zh-Hant-MO'), 'zh-Hant')
  assert.equal(getAutoFallbackLanguage('zh-Hans-CN'), 'zh-Hans')
})

