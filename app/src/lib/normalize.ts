/** Character class body from the shared contract. JS `\s` and Python `\s` differ, so neither is used. */
export const WHITESPACE =
  '\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff'

const RUNS = new RegExp(`[${WHITESPACE}]+`, 'g')
const EDGES = new RegExp(`^[${WHITESPACE}]+|[${WHITESPACE}]+$`, 'g')

export function trimSpace(text: string): string {
  return text.replace(EDGES, '')
}

export function normalize(item: string): string {
  // Lowercasing can leave a composable pair (J + caron), so NFKC runs again to stay idempotent.
  const folded = item.normalize('NFKC').toLowerCase().normalize('NFKC')
  return trimSpace(folded.replace(RUNS, ' '))
}
