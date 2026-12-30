export type Status = 'ok' | 'pending' | 'needs_review'
export type Source = 'user' | 'jev' | 'import'
export type PaymentMethod = 'cash' | 'card' | 'cod'

export interface Entry {
  id: string
  item: string
  amount: number
  category: string | null
  confidence: number | null
  status: Status
  source: Source
  payment_method: PaymentMethod | null
  occurred_on: string
  created_at: string
  updated_at: string
  deleted: 0 | 1
  dedupe_key: string | null
}

export interface ItemMapping {
  /** Normalized item text. */
  item: string
  category: string
  source: Source
  updated_at: string
}

export interface SyncResponse {
  cursor: number
  server_id: string
  full_resync: boolean
  has_more: boolean
  changes: { entries: Entry[]; item_mappings: ItemMapping[] }
  categories: string[]
}

/** `dirty` is local only: 1 means the server has not seen this version. */
export type StoredEntry = Entry & { dirty: 0 | 1 }
export type StoredMapping = ItemMapping & { dirty: 0 | 1 }

export interface CategoryTotal {
  category: string | null
  total: number
  count: number
}

export interface Summary {
  month: string
  total: number
  count: number
  by_category: CategoryTotal[]
}
