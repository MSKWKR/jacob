// Test support only (imported by *.test.ts): an in-memory server that follows the sync contract.
import { db, setMeta } from './db'
import { entryBeats, mappingBeats } from './merge'
import type { Entry, ItemMapping, SyncResponse } from './types'

export async function resetDb(): Promise<void> {
  await db.delete()
  await db.open()
}

export async function setTestDevice(token = 'test-token'): Promise<void> {
  await setMeta('ledger', 'personal')
  await setMeta('email', 'alice@example.com')
  await setMeta('email_verified', true)
  await setMeta('token', token)
}

type Versioned<T> = { row: T; rev: number }

export interface SyncBody {
  since: number | null
  server_id: string | null
  changes: { entries: Entry[]; item_mappings: ItemMapping[] }
}

export class FakeServer {
  serverId: string = crypto.randomUUID()
  rev = 0
  entries = new Map<string, Versioned<Entry>>()
  mappings = new Map<string, Versioned<ItemMapping>>()
  categories = ['Food', 'Shopping', 'Other']
  syncs: SyncBody[] = []
  classifyCalls: { item: string; amount: number }[] = []
  classify: (item: string) => unknown = () => ({
    category: null,
    confidence: null,
    status: 'pending',
    source: null,
    mapping: null,
  })
  /** Runs before a response is returned; lets a test edit data or fail while in flight. */
  during: (path: string, call: number) => unknown = () => undefined

  /** Loses all data, as a new server (other id) or a restore of an old backup (same id) would. */
  replace(serverId: string = crypto.randomUUID()): void {
    this.serverId = serverId
    this.rev = 0
    this.entries.clear()
    this.mappings.clear()
  }

  put(entry: Entry): void {
    this.entries.set(entry.id, { row: entry, rev: ++this.rev })
  }

  putMapping(mapping: ItemMapping): void {
    this.mappings.set(mapping.item, { row: mapping, rev: ++this.rev })
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const path = new URL(String(input), 'https://host.example').pathname
    const body = JSON.parse(String(init?.body))
    let answer: unknown
    let call: number
    if (path === '/api/v1/sync') {
      call = this.syncs.push(body)
      answer = this.sync(body)
    } else {
      call = this.classifyCalls.push(body)
      answer = this.classify(body.item)
    }
    const override = await this.during(path, call)
    return override instanceof Response ? override : Response.json(answer)
  }

  private sync({ since, server_id, changes }: SyncBody): SyncResponse {
    const foreign = (server_id !== null && server_id !== this.serverId) || (since ?? 0) > this.rev
    const from = foreign ? 0 : (since ?? 0)
    const lostEntries: string[] = []
    const lostMappings: string[] = []
    for (const row of changes.entries) {
      const old = this.entries.get(row.id)?.row
      if (!old || entryBeats(row, old)) this.put(row)
      else if (JSON.stringify(old) !== JSON.stringify(row)) lostEntries.push(row.id)
    }
    for (const row of changes.item_mappings) {
      const old = this.mappings.get(row.item)?.row
      if (!old || mappingBeats(row, old)) this.putMapping(row)
      else if (JSON.stringify(old) !== JSON.stringify(row)) lostMappings.push(row.item)
    }
    const changed = <T>(rows: Map<string, Versioned<T>>, lost: string[]) =>
      [...rows].filter(([key, v]) => v.rev > from || lost.includes(key)).map(([, v]) => v.row)
    return {
      cursor: this.rev,
      server_id: this.serverId,
      full_resync: foreign,
      has_more: false,
      changes: {
        entries: changed(this.entries, lostEntries),
        item_mappings: changed(this.mappings, lostMappings),
      },
      categories: this.categories,
    }
  }
}
