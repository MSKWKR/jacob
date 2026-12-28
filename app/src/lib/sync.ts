import { ApiError, postJson, type ApiErrorKind } from './api'
import { bumpIso, nowIso } from './dates'
import { db, getMeta, setMeta } from './db'
import { getValidIdToken } from './firebaseAuth'
import { entryBeats, mappingBeats, pickEntry, pickMapping } from './merge'
import { normalize } from './normalize'
import { getSessionEpoch, onSessionReset } from './sessionEpoch'
import { getSettings, type Settings } from './settings'
import type { Entry, ItemMapping, Source, StoredEntry, StoredMapping } from './types'
import { isMapping, isRecord, isTimestamp, isValidCategory, SOURCES } from './validate'

const BATCH = 500
const CLASSIFY_LIMIT = 50
const MAX_FAILURES = 3
const SYNC_TIMEOUT = 30_000
// Longer than the server's own classifier timeout, so its "pending" answer arrives.
const CLASSIFY_TIMEOUT = 20_000
const DEBOUNCE = 1500

export type SyncErrorKind = ApiErrorKind | 'not_configured'

export type SyncState =
  | { status: 'idle' | 'syncing' | 'ok'; error: null; message: null }
  | { status: 'error'; error: SyncErrorKind; message: string }

let state: SyncState = { status: 'idle', error: null, message: null }
const listeners = new Set<() => void>()

/** `subscribe` and `getSnapshot` plug into React's useSyncExternalStore. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getSnapshot(): SyncState {
  return state
}

function setState(next: SyncState): void {
  state = next
  listeners.forEach((listener) => listener())
}

interface Rows {
  entries: StoredEntry[]
  mappings: StoredMapping[]
}

interface SyncResponse {
  cursor: number
  server_id: string
  full_resync: boolean
  has_more?: boolean
  changes: { entries: Entry[]; item_mappings: ItemMapping[] }
  categories: string[]
}

function isRows(value: unknown, key: 'id' | 'item'): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (row) => isRecord(row) && typeof row[key] === 'string' && isTimestamp(row.updated_at),
    )
  )
}

function parseResponse(body: unknown): SyncResponse {
  if (
    isRecord(body) &&
    Number.isInteger(body.cursor) &&
    typeof body.server_id === 'string' &&
    typeof body.full_resync === 'boolean' &&
    (body.has_more === undefined || typeof body.has_more === 'boolean') &&
    isRecord(body.changes) &&
    isRows(body.changes.entries, 'id') &&
    isRows(body.changes.item_mappings, 'item') &&
    Array.isArray(body.categories) &&
    body.categories.every((name) => typeof name === 'string')
  ) {
    return body as unknown as SyncResponse
  }
  throw new ApiError('server', 'The server sent an unexpected answer.')
}

async function dirtyRows(): Promise<Rows> {
  return db.transaction('r', db.entries, db.item_mappings, async () => ({
    entries: await db.entries.where('dirty').equals(1).toArray(),
    mappings: await db.item_mappings.where('dirty').equals(1).toArray(),
  }))
}

/**
 * Stores one response. A full resync request makes every local row dirty (in the same transaction,
 * so a crash cannot lose it). If it is refused, the old cursor and server id are kept, so that a
 * different server asks again.
 */
async function apply(
  response: SyncResponse,
  sent: Rows,
  refused: boolean,
  epoch: number,
  expectedLedger: string,
): Promise<boolean> {
  return db.transaction('rw', db.entries, db.item_mappings, db.meta, async () => {
    if (epoch !== getSessionEpoch() || (await getMeta<string>('ledger')) !== expectedLedger) {
      return false
    }
    // A row edited while the request was in flight has a newer updated_at and stays dirty.
    for (const row of sent.entries) {
      const local = await db.entries.get(row.id)
      if (local?.updated_at === row.updated_at) await db.entries.update(row.id, { dirty: 0 })
    }
    for (const row of sent.mappings) {
      const local = await db.item_mappings.get(row.item)
      if (local?.updated_at === row.updated_at) {
        await db.item_mappings.update(row.item, { dirty: 0 })
      }
    }

    const { entries, item_mappings } = response.changes
    const localEntries = await db.entries.bulkGet(entries.map((e) => e.id))
    await db.entries.bulkPut(
      entries
        .filter((e, i) => !localEntries[i] || !entryBeats(localEntries[i], e))
        .map((e) => ({ ...pickEntry(e), dirty: 0 as const })),
    )
    const localMappings = await db.item_mappings.bulkGet(item_mappings.map((m) => m.item))
    await db.item_mappings.bulkPut(
      item_mappings
        .filter((m, i) => !localMappings[i] || !mappingBeats(localMappings[i], m))
        .map((m) => ({ ...pickMapping(m), dirty: 0 as const })),
    )

    if (!refused) {
      await setMeta('cursor', response.cursor)
      await setMeta('server_id', response.server_id)
    }
    if (response.categories.length > 0) await setMeta('categories', response.categories)
    // Also when refused: this push raises a restored server's rev, maybe past our cursor, and then
    // it would not ask again.
    if (response.full_resync) {
      await db.entries.toCollection().modify({ dirty: 1 })
      await db.item_mappings.toCollection().modify({ dirty: 1 })
    }
    return true
  })
}

async function postAuthenticated(
  settings: Settings,
  path: string,
  body: unknown,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<unknown> {
  const token = settings.refreshToken ? await getValidIdToken() : settings.token
  try {
    return await postJson({ token, ledger: settings.ledger }, path, body, timeoutMs, signal)
  } catch (error) {
    if (error instanceof ApiError && error.kind === 'unauthorized' && settings.refreshToken) {
      const refreshed = await getValidIdToken(true)
      return await postJson({ token: refreshed, ledger: settings.ledger }, path, body, timeoutMs, signal)
    }
    throw error
  }
}

/** Pushes all dirty rows and pulls server changes. Always makes at least one request. */
async function exchange(
  settings: Settings,
  epoch: number,
  signal: AbortSignal,
): Promise<boolean> {
  const ledger = settings.ledger!
  let queue = await dirtyRows()
  let resynced = false
  let hasMore: boolean
  do {
    if (epoch !== getSessionEpoch()) return false
    const sent = {
      entries: queue.entries.splice(0, BATCH),
      mappings: queue.mappings.splice(0, BATCH),
    }
    const body = {
      since: (await getMeta<number>('cursor')) ?? null,
      server_id: (await getMeta<string>('server_id')) ?? null,
      changes: {
        entries: sent.entries.map(pickEntry),
        item_mappings: sent.mappings.map(pickMapping),
      },
    }
    const response = parseResponse(
      await postAuthenticated(settings, '/api/v1/sync', body, SYNC_TIMEOUT, signal),
    )
    if (response.has_more && !response.full_resync && response.cursor <= (body.since ?? 0)) {
      throw new ApiError('server', 'The server returned a sync page without advancing its cursor.')
    }
    if (!(await apply(response, sent, resynced && response.full_resync, epoch, ledger))) {
      return false
    }
    hasMore = response.has_more === true
    if (response.full_resync) {
      // One resync per run. A second one waits for a later, debounced run: not backed up yet.
      if (resynced) {
        if (epoch === getSessionEpoch()) requestSync()
        return true
      }
      resynced = true
      queue = await dirtyRows()
    }
  } while (hasMore || queue.entries.length > 0 || queue.mappings.length > 0)
  await db.transaction('rw', db.meta, async () => {
    if (epoch !== getSessionEpoch() || (await getMeta<string>('ledger')) !== ledger) return
    await setMeta('last_backup_at', nowIso())
  })
  return epoch === getSessionEpoch()
}

/** Applies one classify answer to entries that are still pending with that item. */
async function applyClassification(
  key: string,
  result: unknown,
  epoch: number,
  expectedLedger: string,
): Promise<boolean> {
  if (!isRecord(result)) return false
  const { category, status, confidence, source, mapping } = result
  if (status !== 'ok' && status !== 'needs_review') return false
  // A filtered item has no model suggestion. Keep the entry and stop automatic retries.
  if (!isValidCategory(category) && !(status === 'needs_review' && category === null)) return false
  return db.transaction('rw', db.entries, db.item_mappings, db.meta, async () => {
    if (epoch !== getSessionEpoch() || (await getMeta<string>('ledger')) !== expectedLedger) {
      return false
    }
    if (
      category !== null &&
      isMapping(mapping) &&
      mapping.item === key &&
      mapping.category === category
    ) {
      const incoming = pickMapping(mapping)
      const local = await db.item_mappings.get(incoming.item)
      if (!local || !mappingBeats(local, incoming)) {
        await db.item_mappings.put({ ...incoming, dirty: 0 })
      }
    }
    return (
      (await db.entries
        .where('status')
        .equals('pending')
        .filter((e) => !e.deleted && normalize(e.item) === key)
        .modify((e) => {
          e.category = category
          e.status = status
          e.confidence =
            typeof confidence === 'number' && confidence >= 0 && confidence <= 1 ? confidence : null
          if (category !== null) {
            e.source = SOURCES.includes(source) ? (source as Source) : 'jev'
          }
          e.updated_at = bumpIso(e.updated_at)
          e.dirty = 1
        })) > 0
    )
  })
}

function shuffle<T>(list: T[]): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[list[i], list[j]] = [list[j], list[i]]
  }
  return list
}

/**
 * One call per distinct pending item, in random order so that items which always fail cannot starve
 * the rest. Stops early for a requested sync, whose run pushes first and then continues here.
 */
async function classifyPending(
  settings: Settings,
  epoch: number,
  signal: AbortSignal,
): Promise<void> {
  const ledger = settings.ledger!
  const pending = await db.entries
    .where('status')
    .equals('pending')
    .filter((e) => !e.deleted)
    .toArray()
  pending.sort((a, b) => b.updated_at.localeCompare(a.updated_at))
  const items = new Map<string, StoredEntry>()
  for (const entry of pending) {
    const key = normalize(entry.item)
    if (!items.has(key)) items.set(key, entry)
  }

  let changed = false
  let failure: unknown
  let failed = 0 // consecutive
  for (const [key, { item, amount }] of shuffle([...items]).slice(0, CLASSIFY_LIMIT)) {
    if (again || failed >= MAX_FAILURES || epoch !== getSessionEpoch()) break
    try {
      const result = await postAuthenticated(
        settings,
        '/api/v1/classify',
        { item, amount },
        CLASSIFY_TIMEOUT,
        signal,
      )
      if (epoch !== getSessionEpoch()) return
      failed = isRecord(result) && result.status !== 'pending' ? 0 : failed + 1
      if (await applyClassification(key, result, epoch, ledger)) changed = true
    } catch (error) {
      if (epoch !== getSessionEpoch()) return
      failure ??= error
      failed++
      // A server error may concern this item only; anything else will fail for all of them.
      if (!(error instanceof ApiError && error.kind === 'server')) break
    }
  }
  if (changed && epoch === getSessionEpoch()) await exchange(settings, epoch, signal)
  if (failure && epoch === getSessionEpoch()) throw failure
}

let activeController: AbortController | null = null

async function runOnce(): Promise<void> {
  const epoch = getSessionEpoch()
  const controller = new AbortController()
  activeController = controller
  try {
    const settings = await getSettings()
    if (epoch !== getSessionEpoch()) return
    if (!settings.ledger || !settings.emailVerified || (!settings.token && !settings.refreshToken)) {
      setState({
        status: 'error',
        error: 'not_configured',
        message: 'Sign in to sync.',
      })
      return
    }
    setState({ status: 'syncing', error: null, message: null })
    if (!(await exchange(settings, epoch, controller.signal))) return
    await classifyPending(settings, epoch, controller.signal)
    if (epoch !== getSessionEpoch()) return
    setState({ status: 'ok', error: null, message: null })
  } catch (error) {
    if (epoch !== getSessionEpoch()) return
    setState(
      error instanceof ApiError
        ? { status: 'error', error: error.kind, message: error.message }
        : { status: 'error', error: 'server', message: 'Sync failed.' },
    )
  } finally {
    if (activeController === controller) activeController = null
  }
}

let running: Promise<SyncState> | null = null
let again = false

/**
 * Runs a sync, or joins the running one and asks it for one more pass. Never rejects: the outcome is
 * the returned state.
 */
export function syncNow(): Promise<SyncState> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await runOnce()
      } while (again)
      return state
    } finally {
      running = null
    }
  })()
  return running
}

let timer: ReturnType<typeof setTimeout> | undefined

/** Debounced `syncNow`, for after mutations. */
export function requestSync(): void {
  clearTimeout(timer)
  timer = setTimeout(() => void syncNow(), DEBOUNCE)
}

onSessionReset(() => {
  clearTimeout(timer)
  timer = undefined
  again = false
  activeController?.abort()
  activeController = null
  setState({ status: 'idle', error: null, message: null })
})
