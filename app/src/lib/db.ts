import Dexie, { type Table } from 'dexie'
import type { StoredEntry, StoredMapping } from './types'

interface MetaRow {
  key: string
  value: unknown
}

class JacobDb extends Dexie {
  entries!: Table<StoredEntry, string>
  item_mappings!: Table<StoredMapping, string>
  meta!: Table<MetaRow, string>

  constructor() {
    super(import.meta.env.MODE === 'demo' ? 'jacob-demo' : 'jacob-private-ledger')
    this.version(1).stores({
      entries: 'id, occurred_on, updated_at, dirty, status',
      item_mappings: 'item, dirty',
      meta: 'key',
    })
  }
}

export const db = new JacobDb()

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await db.meta.get(key))?.value as T | undefined
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await db.meta.put({ key, value })
}
