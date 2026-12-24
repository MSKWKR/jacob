import type { Entry, ItemMapping } from './types'

export function entryBeats(a: Entry, b: Entry): boolean {
  return a.updated_at > b.updated_at
}

/** A `user` mapping beats a non-`user` one regardless of time; otherwise strictly newer wins. */
export function mappingBeats(a: ItemMapping, b: ItemMapping): boolean {
  if ((a.source === 'user') !== (b.source === 'user')) return a.source === 'user'
  return a.updated_at > b.updated_at
}

/** Strips local-only fields before a row is sent, exported or stored from outside. */
export function pickEntry(e: Entry): Entry {
  return {
    id: e.id,
    item: e.item,
    amount: e.amount,
    category: e.category,
    confidence: e.confidence,
    status: e.status,
    source: e.source,
    payment_method: e.payment_method,
    occurred_on: e.occurred_on,
    created_at: e.created_at,
    updated_at: e.updated_at,
    deleted: e.deleted,
    dedupe_key: e.dedupe_key,
  }
}

export function pickMapping(m: ItemMapping): ItemMapping {
  return { item: m.item, category: m.category, source: m.source, updated_at: m.updated_at }
}
