import { normalize, trimSpace, WHITESPACE } from './normalize'
import { isValidAmount } from './validate'

const NUMBER = /(?:(?:NT)?\$)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)[元塊圓]?/gi
const SPACE = new RegExp(`^[${WHITESPACE}]$`)
// Full-width punctuation is listed one by one: the full-width hyphen in "７－１１" must not count.
const CJK =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}（）「」『』【】〔〕《》〈〉、。：！？～]$/u

export interface ParsedEntry {
  item: string
  amount: number
}

/** The last number token is the amount; everything else, as typed, is the item. */
export function parseEntry(text: string): ParsedEntry | null {
  // NFKC finds full-width numbers, while `starts`/`ends` map each position back to the typed text.
  let folded = ''
  const starts: number[] = []
  const ends: number[] = []
  let offset = 0
  for (const char of text) {
    for (const unit of char.normalize('NFKC').split('')) {
      folded += unit
      starts.push(offset)
      ends.push(offset + char.length)
    }
    offset += char.length
  }

  let found: { amount: number; from: number; to: number } | null = null
  for (const match of folded.matchAll(NUMBER)) {
    const from = starts[match.index]
    const last = match.index + match[0].length
    const before = Array.from(text.slice(0, from)).pop()
    const after = folded[last]
    if (before !== undefined && !SPACE.test(before) && !CJK.test(before)) continue
    if (after !== undefined && !SPACE.test(after)) continue
    found = { amount: Number(match[1].replaceAll(',', '')), from, to: ends[last - 1] }
  }
  if (!found || !isValidAmount(found.amount)) return null

  const item = [text.slice(0, found.from), text.slice(found.to)]
    .map(trimSpace)
    .filter(Boolean)
    .join(' ')
  return normalize(item) ? { item, amount: found.amount } : null
}

const AMOUNT = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$|^\.\d+$/

export function toAmount(text: string): number {
  const folded = text.normalize('NFKC').trim()
  return AMOUNT.test(folded) ? Number(folded.replaceAll(',', '')) : NaN
}
