import { monthOf } from './dates'
import type { CategoryTotal, Entry, Summary } from './types'

/** Half up to 2 decimals; the server rounds the same way. */
export function round2(value: number): number {
  return Math.round(value * 100) / 100
}

/** Python string order (by code point). `<` compares UTF-16 units and localeCompare is locale dependent. */
function compareCodePoints(a: string, b: string): number {
  const left = Array.from(a)
  const right = Array.from(b)
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    const diff = left[i].codePointAt(0)! - right[i].codePointAt(0)!
    if (diff !== 0) return diff
  }
  return left.length - right.length
}

function compareTotals(a: CategoryTotal, b: CategoryTotal): number {
  if (a.total !== b.total) return b.total - a.total
  if (a.category === null) return b.category === null ? 0 : 1
  if (b.category === null) return -1
  return compareCodePoints(a.category, b.category)
}

export function summarize(entries: readonly Entry[], month: string, categories: readonly string[]): Summary {
  const active = new Set(categories)
  const groups = new Map<string | null, CategoryTotal>()
  let total = 0
  let count = 0
  for (const entry of entries) {
    if (entry.deleted || monthOf(entry.occurred_on) !== month) continue
    const category = entry.category !== null && active.has(entry.category) ? entry.category : null
    const group = groups.get(category) ?? { category, total: 0, count: 0 }
    group.total += entry.amount
    group.count += 1
    groups.set(category, group)
    total += entry.amount
    count += 1
  }
  const by_category = [...groups.values()]
    .map((group) => ({ ...group, total: round2(group.total) }))
    .sort(compareTotals)
  return { month, total: round2(total), count, by_category }
}
