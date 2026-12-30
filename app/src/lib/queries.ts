// Read helpers for useLiveQuery. They only read through Dexie, so live queries observe them.
import { db } from './db'
import { getCategories } from './settings'
import { round2, summarize } from './summarize'
import type { StoredEntry } from './types'

export interface RecentEntries {
  /** Newest date first, then newest created first. */
  entries: StoredEntry[]
  hasMore: boolean
  /** Full total of each date in `entries`, including rows beyond the page. */
  dayTotals: Record<string, number>
}

const alive = (entry: StoredEntry) => !entry.deleted

const newestFirst = (a: StoredEntry, b: StoredEntry) =>
  b.occurred_on.localeCompare(a.occurred_on) || b.created_at.localeCompare(a.created_at)

export async function recentEntries(limit = 50, matches?: (entry: StoredEntry) => boolean): Promise<RecentEntries> {
  const include = matches ? (entry: StoredEntry) => alive(entry) && matches(entry) : alive
  return db.transaction('r', db.entries, async () => {
    const page = await db.entries
      .orderBy('occurred_on')
      .reverse()
      .filter(include)
      .limit(limit + 1)
      .toArray()
    if (page.length === 0) return { entries: [], hasMore: false, dayTotals: {} }
    // Load the oldest shown date completely, so the page cut and its day total are right.
    const oldest = page[Math.min(limit, page.length) - 1].occurred_on
    const rows = (
      await db.entries.where('occurred_on').aboveOrEqual(oldest).filter(include).toArray()
    ).sort(newestFirst)
    const dayTotals: Record<string, number> = {}
    for (const row of rows) {
      dayTotals[row.occurred_on] = round2((dayTotals[row.occurred_on] ?? 0) + row.amount)
    }
    return {
      entries: rows.slice(0, limit),
      hasMore: rows.length > limit || page.length > limit,
      dayTotals,
    }
  })
}

export async function needsReview(): Promise<StoredEntry[]> {
  const rows = await db.entries.where('status').equals('needs_review').filter(alive).toArray()
  return rows.sort(newestFirst)
}

export async function entriesForMonth(month: string): Promise<StoredEntry[]> {
  return db.entries
    .where('occurred_on')
    .between(`${month}-01`, `${month}-31`, true, true)
    .filter(alive)
    .toArray()
}

export async function summaryForMonth(month: string) {
  const [entries, categories] = await Promise.all([entriesForMonth(month), getCategories()])
  return summarize(entries, month, categories)
}

/** Number of rows (entries and item mappings) the server has not received. */
export async function dirtyCount(): Promise<number> {
  return db.transaction('r', db.entries, db.item_mappings, async () => {
    const entries = await db.entries.where('dirty').equals(1).count()
    const mappings = await db.item_mappings.where('dirty').equals(1).count()
    return entries + mappings
  })
}
