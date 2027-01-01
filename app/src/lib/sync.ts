import { ApiError, postJson, type ApiErrorKind } from './api'
import { bumpIso, nowIso } from './dates'
import { db, getMeta, setMeta } from './db'
import { withIdToken } from './firebaseAuth'
import { t } from './locale'
import { entryBeats, mappingBeats, pickEntry, pickMapping } from './merge'
import { normalize } from './normalize'
import { getSessionEpoch, onSessionReset } from './sessionEpoch'
import { getSettings, isSignedIn, type Settings } from './settings'
import type { ItemMapping, Source, StoredEntry, StoredMapping, SyncResponse } from './types'
import { isMapping, isRecord, isTimestamp, isValidCategory, SOURCES } from './validate'

const BATCH = 500
const CLASSIFY_LIMIT = 50
const CLASSIFY_FLUSH_BATCH = 8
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
    // Older servers sent a single page without has_more.
    return { ...body, has_more: body.has_more ?? false } as unknown as SyncResponse
  }
  throw new ApiError('server', t('The server sent an unexpected answer.', '伺服器回應格式有誤。'))
}

async function dirtyRows(): Promise<Rows> {
  return db.transaction('r', db.entries, db.item_mappings, async () => ({
    entries: await db.entries.where('dirty').equals(1).toArray(),
    mappings: await db.item_mappings.where('dirty').equals(1).toArray(),
  }))
}

function sameCategories(a: readonly string[] | undefined, b: readonly string[]): boolean {
  return a !== undefined && a.length === b.length && a.every((name, i) => name === b[i])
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
  queueEmpty: boolean,
  epoch: number,
  expectedLedger: string,
): Promise<boolean> {
  return db.transaction('rw', db.entries, db.item_mappings, db.meta, async () => {
    if (epoch !== getSessionEpoch() || (await getMeta<string>('ledger')) !== expectedLedger) {
      return false
    }
    // A row edited while the request was in flight has a newer updated_at and stays dirty.
    const entriesToPut = new Map<string, StoredEntry>()
    if (sent.entries.length > 0) {
      const currentSent = await db.entries.bulkGet(sent.entries.map((row) => row.id))
      for (let i = 0; i < sent.entries.length; i++) {
        const local = currentSent[i]
        if (local && local.updated_at === sent.entries[i].updated_at && local.dirty !== 0) {
          entriesToPut.set(local.id, { ...local, dirty: 0 })
        }
      }
    }
    const mappingsToPut = new Map<string, StoredMapping>()
    if (sent.mappings.length > 0) {
      const currentSent = await db.item_mappings.bulkGet(sent.mappings.map((row) => row.item))
      for (let i = 0; i < sent.mappings.length; i++) {
        const local = currentSent[i]
        if (local && local.updated_at === sent.mappings[i].updated_at && local.dirty !== 0) {
          mappingsToPut.set(local.item, { ...local, dirty: 0 })
        }
      }
    }

    const { entries, item_mappings } = response.changes
    if (entries.length > 0) {
      const localEntries = await db.entries.bulkGet(entries.map((e) => e.id))
      for (let i = 0; i < entries.length; i++) {
        const incoming = entries[i]
        const local = entriesToPut.get(incoming.id) ?? localEntries[i]
        if (!local || !entryBeats(local, incoming)) {
          entriesToPut.set(incoming.id, { ...pickEntry(incoming), dirty: 0 })
        }
      }
    }
    if (entriesToPut.size > 0) await db.entries.bulkPut([...entriesToPut.values()])

    if (item_mappings.length > 0) {
      const localMappings = await db.item_mappings.bulkGet(item_mappings.map((m) => m.item))
      for (let i = 0; i < item_mappings.length; i++) {
        const incoming = item_mappings[i]
        const local = mappingsToPut.get(incoming.item) ?? localMappings[i]
        if (!local || !mappingBeats(local, incoming)) {
          mappingsToPut.set(incoming.item, { ...pickMapping(incoming), dirty: 0 })
        }
      }
    }
    if (mappingsToPut.size > 0) await db.item_mappings.bulkPut([...mappingsToPut.values()])

    if (!refused) {
      if ((await getMeta<number>('cursor')) !== response.cursor) {
        await setMeta('cursor', response.cursor)
      }
      if ((await getMeta<string>('server_id')) !== response.server_id) {
        await setMeta('server_id', response.server_id)
      }
    }
    if (
      response.categories.length > 0 &&
      !sameCategories(await getMeta<string[]>('categories'), response.categories)
    ) {
      await setMeta('categories', response.categories)
    }
    // Also when refused: this push raises a restored server's rev, maybe past our cursor, and then
    // it would not ask again.
    let needsPush = !queueEmpty
    if (response.full_resync) {
      const entryCount = await db.entries.toCollection().modify({ dirty: 1 })
      const mappingCount = await db.item_mappings.toCollection().modify({ dirty: 1 })
      // A full resync replaces the queue. An empty ledger has no re-push.
      needsPush = entryCount > 0 || mappingCount > 0
    }
    if (!refused && !response.has_more && !needsPush) {
      await setMeta('last_backup_at', nowIso())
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
  return withIdToken(settings, signal, (token) =>
    postJson({ token, ledger: settings.ledger }, path, body, timeoutMs, signal),
  )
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
      throw new ApiError('server', t('The server returned a sync page without advancing its cursor.', '伺服器未更新同步游標，請稍後再試。'))
    }
    hasMore = response.has_more === true
    const queueEmpty = queue.entries.length === 0 && queue.mappings.length === 0
    if (!(await apply(response, sent, resynced && response.full_resync, queueEmpty, epoch, ledger))) {
      return false
    }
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
  return epoch === getSessionEpoch()
}

interface ParsedClassification {
  key: string
  receivedAt: string
  category: string | null
  status: 'ok' | 'needs_review'
  confidence: number | null
  source: Source | null
  mapping: ItemMapping | null
}

function parseClassification(key: string, result: unknown): ParsedClassification | null {
  if (!isRecord(result)) return null
  const { category, status, confidence, source, mapping } = result
  if (status !== 'ok' && status !== 'needs_review') return null
  // A filtered item has no model suggestion. Keep the entry and stop automatic retries.
  if (!isValidCategory(category) && !(status === 'needs_review' && category === null)) return null
  return {
    key,
    receivedAt: nowIso(),
    category,
    status,
    confidence:
      typeof confidence === 'number' && confidence >= 0 && confidence <= 1 ? confidence : null,
    source: category !== null ? (SOURCES.includes(source) ? (source as Source) : 'jev') : null,
    mapping:
      category !== null &&
      isMapping(mapping) &&
      mapping.item === key &&
      mapping.category === category
        ? pickMapping(mapping)
        : null,
  }
}

/** Applies a batch of classify answers to entries that are still pending with those items. */
async function applyClassifications(
  batch: ParsedClassification[],
  epoch: number,
  expectedLedger: string,
): Promise<boolean> {
  if (batch.length === 0) return false
  return db.transaction('rw', db.entries, db.item_mappings, db.meta, async () => {
    if (epoch !== getSessionEpoch() || (await getMeta<string>('ledger')) !== expectedLedger) {
      return false
    }
    const mappings = batch.map((c) => c.mapping).filter((m): m is ItemMapping => m !== null)
    if (mappings.length > 0) {
      const localMappings = await db.item_mappings.bulkGet(mappings.map((m) => m.item))
      const mappingsToPut = mappings
        .filter((incoming, i) => {
          const local = localMappings[i]
          return !local || !mappingBeats(local, incoming)
        })
        .map((incoming) => ({ ...incoming, dirty: 0 as const }))
      if (mappingsToPut.length > 0) await db.item_mappings.bulkPut(mappingsToPut)
    }
    const byKey = new Map(batch.map((c) => [c.key, c]))
    const pendingRows = await db.entries
      .where('status')
      .equals('pending')
      .filter((e) => !e.deleted && byKey.has(normalize(e.item)))
      .toArray()
    if (pendingRows.length === 0) return false
    await db.entries.bulkPut(
      pendingRows.map((entry) => {
        const c = byKey.get(normalize(entry.item))!
        return {
          ...entry,
          category: c.category,
          status: c.status,
          confidence: c.confidence,
          source: c.source ?? entry.source,
          // Waiting for the rest of the batch must not win over a later edit on another phone.
          updated_at: bumpIso(entry.updated_at, c.receivedAt),
          dirty: 1 as const,
        }
      }),
    )
    return true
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
  let failure: ApiError | undefined
  let failed = 0 // consecutive
  const batch: ParsedClassification[] = []
  const flush = async () => {
    if (batch.length === 0 || epoch !== getSessionEpoch()) return
    const pendingBatch = batch.splice(0, batch.length)
    if (await applyClassifications(pendingBatch, epoch, ledger)) changed = true
  }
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
      const parsed = parseClassification(key, result)
      if (parsed) {
        batch.push(parsed)
        if (batch.length >= CLASSIFY_FLUSH_BATCH) await flush()
      }
    } catch (error) {
      if (epoch !== getSessionEpoch()) return
      failed++
      // A server error may concern this item only; anything else will fail for all of them.
      if (!(error instanceof ApiError && error.kind === 'server')) {
        await flush()
        throw error
      }
      failure ??= error
    }
  }
  await flush()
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
    if (!isSignedIn(settings)) {
      setState({
        status: 'error',
        error: 'not_configured',
        message: t('Sign in to sync.', '請登入以同步資料。'),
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
        : { status: 'error', error: 'server', message: t('Sync failed.', '同步失敗。') },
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
  clearTimeout(timer)
  timer = undefined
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

/** Aborts an in-flight network request (e.g. when going offline) so a dead socket does not stall recovery. */
export function abortSync(): void {
  clearTimeout(timer)
  timer = undefined
  again = false
  activeController?.abort()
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
