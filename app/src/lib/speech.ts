import { locale } from './locale'

type Result = ArrayLike<{ transcript: string }> & { isFinal: boolean }
interface Recognition {
  lang: string
  interimResults: boolean
  onstart: (() => void) | null
  onresult: ((event: { results: ArrayLike<Result> }) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void
  abort(): void
}

export type SpeechState =
  | { status: 'starting' | 'listening' | 'heard'; text: string }
  | { status: 'unsupported' | 'permission' | 'quiet' | 'failed' }

/** Use the browser's speech recognition; no microphone audio goes to JACOB. */
export function listen(report: (state: SpeechState) => void): () => void {
  const scope = window as Window & {
    SpeechRecognition?: new () => Recognition
    webkitSpeechRecognition?: new () => Recognition
  }
  const Engine = scope.SpeechRecognition ?? scope.webkitSpeechRecognition
  if (!Engine) {
    report({ status: 'unsupported' })
    return () => undefined
  }

  const engine = new Engine()
  engine.lang = locale === 'zh-TW' ? locale : 'en-US'
  engine.interimResults = true
  let active = true
  let text = ''
  let timer: ReturnType<typeof setTimeout>
  const stop = () => {
    active = false
    clearTimeout(timer)
    engine.abort()
  }
  const finish = (state: SpeechState) => {
    if (!active) return
    stop()
    report(state)
  }
  const heard = () => finish(text ? { status: 'heard', text: spokenPrice(text) } : { status: 'quiet' })
  report({ status: 'starting', text: '' })
  timer = setTimeout(() => finish({ status: 'failed' }), 6000)
  engine.onstart = () => {
    if (!active) return
    clearTimeout(timer)
    timer = setTimeout(heard, 18_000)
    report({ status: 'listening', text })
  }
  engine.onresult = ({ results }) => {
    if (!active) return
    const segments = Array.from(results)
    text = segments.map((part) => part[0].transcript).join(' ').trim().replace(/[。.!！?？]+$/u, '')
    if (segments.at(-1)?.isFinal) heard()
    else report({ status: 'listening', text })
  }
  engine.onerror = ({ error }) => {
    if (error === 'not-allowed' || error === 'service-not-allowed') finish({ status: 'permission' })
    else finish({ status: error === 'no-speech' ? 'quiet' : 'failed' })
  }
  engine.onend = heard
  try {
    engine.start()
  } catch {
    finish({ status: 'failed' })
  }
  return () => { if (active) stop() }
}

const digits = '零一二三四五六七八九'
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
const spokenAmount = /([零〇一二兩三四五六七八九十百千萬]+(?:[點点][零〇一二兩三四五六七八九]+)?)\s*(?:元|圓|塊)\s*錢?$/u

/** Turn a spoken Taiwanese price suffix into digits, leaving the item as spoken. */
export function spokenPrice(text: string): string {
  const match = text.match(spokenAmount)
  if (!match) return text
    .replace(/(\d)\s+(?:dollars?|bucks)$/i, '$1')
    .replace(/(\d)\s*(?:元|圓|塊)\s*錢$/u, '$1')
  const item = text.slice(0, match.index).trimEnd()
  if (!item) return text
  const [integer, decimal] = match[1].replaceAll('兩', '二').replaceAll('〇', '零').split(/[點点]/u)
  const parseSection = (section: string): number => {
    if (!/[十百千]/u.test(section)) return Number(Array.from(section, (d) => digits.indexOf(d)).join(''))
    let value = 0
    let digit = 0
    let place = 1
    let zero = false
    for (const char of section) {
      if (units[char]) {
        place = units[char]
        value += (digit || 1) * place
        digit = 0
        zero = false
      } else {
        digit = digits.indexOf(char)
        zero ||= digit === 0
      }
    }
    return value + digit * (zero ? 1 : Math.max(1, place / 10))
  }
  const parts = integer.split('萬')
  if (parts.length > 2) return text
  const value = parts.length === 2 ? parseSection(parts[0]) * 10_000 + parseSection(parts[1]) : parseSection(parts[0])
  const cents = decimal ? '.' + Array.from(decimal, (d) => digits.indexOf(d)).join('') : ''
  return value > 0 || cents ? `${item} ${value}${cents}` : text
}
