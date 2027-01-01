import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db, getMeta, setMeta } from './db'
import { addEntry, deleteEntry, setCategory, updateEntry } from './entries'
import { getCategories } from './settings'
import { abortSync, getSnapshot, requestSync, subscribe, syncNow } from './sync'
import { FakeServer, resetDb, setTestDevice } from './testing'
import type { Entry } from './types'

let server: FakeServer

beforeEach(async () => {
  await resetDb()
  server = new FakeServer()
  vi.stubGlobal('fetch', vi.fn(server.fetch))
  await setTestDevice()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const add = (item: string) =>
  addEntry({
    item,
    amount: 10,
    payment_method: 'card',
    occurred_on: '2026-03-10',
  })

const remote = (changes: Partial<Entry> = {}): Entry => ({
  id: crypto.randomUUID(),
  item: 'rent',
  amount: 100,
  category: 'Other',
  confidence: null,
  status: 'ok',
  source: 'import',
  payment_method: null,
  occurred_on: '2026-03-01',
  created_at: '2026-03-01T00:00:00.000Z',
  updated_at: '2026-03-01T00:00:00.000Z',
  deleted: 0,
  dedupe_key: 'k',
  ...changes,
})

const local = (id: string) => db.entries.get(id)

const found = (category: string) => () => ({
  category,
  confidence: 0.9,
  status: 'ok',
  source: 'jev',
  mapping: null,
})

describe('sync', () => {
  it('reports missing settings without calling anything', async () => {
    await setTestDevice('')
    expect(await syncNow()).toMatchObject({
      status: 'error',
      error: 'not_configured',
    })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('pushes dirty rows without local fields and pulls server rows', async () => {
    const mine = await add('coffee')
    const theirs = remote()
    server.put(theirs)
    const seen: string[] = []
    const stop = subscribe(() => seen.push(getSnapshot().status))

    expect((await syncNow()).status).toBe('ok')
    stop()

    expect(seen).toEqual(['syncing', 'ok'])
    // Every contract field, nulls included, and nothing local.
    expect(Object.keys(server.syncs[0].changes.entries[0]).sort()).toEqual(
      Object.keys(remote()).sort(),
    )
    expect(await local(mine.id)).toMatchObject({ dirty: 0 })
    expect(await local(theirs.id)).toEqual({ ...theirs, dirty: 0 })
    expect(await getMeta('cursor')).toBe(server.rev)
    expect(await getMeta('server_id')).toBe(server.serverId)
    expect(await getMeta('last_backup_at')).toBeDefined()
    expect(await getCategories()).toEqual(server.categories)
  })

  it('resumes an interrupted pull from the last committed page', async () => {
    const first = remote()
    const second = remote({ deleted: 1 })
    server.put(first)
    server.put(second)
    server.during = (_path, call) => {
      if (call === 2) return new Response(null, { status: 503 })
      if (call !== 1) return
      return Response.json({
        cursor: 1,
        server_id: server.serverId,
        full_resync: false,
        has_more: true,
        changes: { entries: [first], item_mappings: [] },
        categories: server.categories,
      })
    }

    expect((await syncNow()).status).toBe('error')
    expect(await getMeta('cursor')).toBe(1)
    expect(await getMeta('last_backup_at')).toBeUndefined()
    expect(await local(second.id)).toBeUndefined()

    expect((await syncNow()).status).toBe('ok')
    expect(server.syncs.map(({ since }) => since)).toEqual([null, 1, 1])
    expect(await local(first.id)).toEqual({ ...first, dirty: 0 })
    expect(await local(second.id)).toEqual({ ...second, dirty: 0 })
    expect(await getMeta('last_backup_at')).toBeDefined()
  })

  it('lets the server copy win a tie and a lost push, but not an older row', async () => {
    const tie = remote()
    const lost = remote()
    const ahead = remote()
    server.put(tie)
    server.put({
      ...lost,
      item: 'server',
      updated_at: '2026-04-01T00:00:00.000Z',
    })
    server.put(ahead)
    await db.entries.bulkAdd([
      { ...tie, item: 'local', dirty: 1 },
      { ...lost, item: 'local', dirty: 1 },
      {
        ...ahead,
        item: 'local',
        updated_at: '2026-04-01T00:00:00.000Z',
        dirty: 0,
      },
    ])

    await syncNow()

    expect(await local(tie.id)).toMatchObject({ item: 'rent', dirty: 0 })
    expect(await local(lost.id)).toMatchObject({ item: 'server', dirty: 0 })
    expect(await local(ahead.id)).toMatchObject({ item: 'local' })
  })

  it('keeps an edit made during the request dirty, for entries and mappings', async () => {
    const entry = await add('coffee')
    await setCategory(entry.id, 'Food')
    server.during = async (path, call) => {
      if (path === '/api/v1/sync' && call === 1) await setCategory(entry.id, 'Other')
    }

    await syncNow()

    expect(await local(entry.id)).toMatchObject({
      category: 'Other',
      dirty: 1,
    })
    expect(await db.item_mappings.get('coffee')).toMatchObject({
      category: 'Other',
      dirty: 1,
    })
    await syncNow()
    expect(server.entries.get(entry.id)?.row.category).toBe('Other')
    expect(server.mappings.get('coffee')?.row.category).toBe('Other')
    expect(await local(entry.id)).toMatchObject({ dirty: 0 })
  })

  it('runs once more when asked during a run', async () => {
    let joined: Promise<unknown> | undefined
    server.during = (_path, call) => {
      if (call === 1) {
        joined = syncNow()
        void syncNow()
      }
    }
    const first = syncNow()
    await first
    expect(joined).toBe(first)
    expect(server.syncs).toHaveLength(2)
  })

  it('debounces requestSync', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    requestSync()
    await vi.advanceTimersByTimeAsync(1000)
    requestSync()
    await vi.advanceTimersByTimeAsync(1499)
    expect(server.syncs).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()
    await vi.waitFor(async () => {
      expect(server.syncs).toHaveLength(1)
      expect(getSnapshot().status).toBe('ok')
      expect(await getMeta('last_backup_at')).toBeDefined()
    })
  })

  it('pushes in batches of 500 and can repeat after a failure halfway', async () => {
    const rows = Array.from({ length: 1100 }, () => ({
      ...remote(),
      dirty: 1 as const,
    }))
    await db.entries.bulkAdd(rows)
    const theirs = remote({ item: 'from server' })
    server.put(theirs)
    server.during = (_path, call) => (call === 2 ? new Response('', { status: 500 }) : undefined)

    expect(await syncNow()).toMatchObject({ status: 'error', error: 'server' })
    expect(await db.entries.where('dirty').equals(1).count()).toBe(600)
    expect(await local(theirs.id)).toBeDefined()
    expect(await getMeta('cursor')).toBe(501)
    expect(await getMeta('last_backup_at')).toBeUndefined()

    server.during = () => undefined
    server.syncs = []
    expect((await syncNow()).status).toBe('ok')
    expect(server.syncs.map((s) => s.changes.entries.length)).toEqual([500, 100])
    expect(server.syncs[0].since).toBe(501)
    expect(server.entries.size).toBe(1101)
  })

  it('re-pushes everything exactly once after switching to another server', async () => {
    const entry = await add('coffee')
    await setCategory(entry.id, 'Food')
    await add('tea')
    await syncNow()

    const other = new FakeServer()
    other.put(remote())
    other.put(remote())
    vi.stubGlobal('fetch', vi.fn(other.fetch))

    expect((await syncNow()).status).toBe('ok')

    expect(other.syncs).toHaveLength(2)
    expect(other.syncs[0].changes.entries).toHaveLength(0)
    expect(other.syncs[1].changes.entries).toHaveLength(4)
    expect(other.syncs[1].changes.item_mappings).toHaveLength(1)
    expect(other.syncs[1].server_id).toBe(other.serverId)
    expect(other.entries.size).toBe(4)
    expect(await db.entries.where('dirty').equals(1).count()).toBe(0)
  })

  it('records a completed full resync when both ledgers are empty', async () => {
    await setMeta('server_id', 'old-server')
    await setMeta('last_backup_at', '2026-03-01T00:00:00.000Z')
    const now = '2026-03-10T12:00:00.000Z'
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) })

    expect((await syncNow()).status).toBe('ok')
    expect(server.syncs).toHaveLength(1)
    expect(await getMeta('server_id')).toBe(server.serverId)
    expect(await getMeta('last_backup_at')).toBe(now)
  })

  it('marks at most one full resync per run', async () => {
    // Keeps the follow-up run from firing after this test.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await add('coffee')
    server.during = () =>
      Response.json({
        cursor: 0,
        server_id: 'x',
        full_resync: true,
        changes: { entries: [], item_mappings: [] },
        categories: [],
      })
    await syncNow()
    expect(fetch).toHaveBeenCalledTimes(3) // push, re-push, and the classify attempt
  })

  it.each([
    ['by another server', () => server.replace()],
    [
      'by a restored backup',
      () => {
        // Only slightly behind: the next batch takes its rev past the phone's cursor again.
        const rev = server.rev - 50
        server.replace(server.serverId)
        server.rev = rev
      },
    ],
  ])('loses no row when replaced twice during one push, the second time %s', async (_, again) => {
    await add('first')
    await syncNow()
    await db.entries.bulkAdd(
      Array.from({ length: 1100 }, () => ({
        ...remote(),
        dirty: 1 as const,
      })),
    )
    await setMeta('last_backup_at', 'before')
    server.replace()
    server.syncs = []
    server.during = (path, call) => {
      if (path === '/api/v1/sync' && call === 2) again()
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

    await syncNow()

    expect(server.syncs).toHaveLength(3)
    expect(await getMeta('last_backup_at')).toBe('before')
    // The refused answer left these alone, so the next run is told to resync again.
    expect(await getMeta('cursor')).toBe(server.syncs[2].since)
    expect(await getMeta('server_id')).toBe(server.syncs[2].server_id)

    await vi.advanceTimersByTimeAsync(1500)
    vi.useRealTimers()
    await vi.waitFor(async () => {
      expect(server.entries.size).toBe(1101)
      expect(getSnapshot().status).toBe('ok')
      expect(await getMeta('last_backup_at')).not.toBe('before')
    })
  })

  it('restores everything after a wipe with since=null', async () => {
    const entry = await add('coffee')
    await setCategory(entry.id, 'Food')
    const deleted = await add('tea')
    await deleteEntry(deleted.id)
    await syncNow()

    await resetDb()
    await setTestDevice()
    server.syncs = []
    await syncNow()

    expect(server.syncs[0]).toMatchObject({ since: null, server_id: null })
    expect(await local(entry.id)).toMatchObject({
      item: 'coffee',
      category: 'Food',
      dirty: 0,
    })
    expect(await local(deleted.id)).toMatchObject({ deleted: 1 })
    expect(await db.item_mappings.get('coffee')).toMatchObject({
      category: 'Food',
    })
  })

  it.each([
    [401, 'unauthorized'],
    [403, 'forbidden_origin'],
    [502, 'server'],
  ])('maps HTTP %i to %s', async (status, error) => {
    await add('coffee')
    server.during = () => new Response('{}', { status })
    expect(await syncNow()).toMatchObject({ status: 'error', error })
  })

  it('keeps entries pending and dirty when the server is unreachable', async () => {
    const entry = await add('coffee')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')))
    expect(await syncNow()).toMatchObject({
      status: 'error',
      error: 'unreachable',
    })
    expect(await local(entry.id)).toMatchObject({
      status: 'pending',
      dirty: 1,
    })
  })

  it('times out a request that never answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ),
    )
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const run = syncNow()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled(), { interval: 0 })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(await run).toMatchObject({ error: 'unreachable' })
  })
})

describe('classification', () => {
  it('asks once per unique item and pushes the results', async () => {
    const a = await add('Bento')
    const b = await add('bento')
    server.classify = () => ({
      ...found('Food')(),
      mapping: {
        item: 'bento',
        category: 'Food',
        source: 'jev',
        updated_at: '2026-03-10T00:00:00.000Z',
      },
    })

    await syncNow()

    expect(server.classifyCalls).toHaveLength(1)
    for (const { id } of [a, b]) {
      expect(await local(id)).toMatchObject({
        category: 'Food',
        source: 'jev',
        dirty: 0,
      })
      expect(server.entries.get(id)?.row).toMatchObject({
        category: 'Food',
        status: 'ok',
      })
    }
    expect(await db.item_mappings.get('bento')).toMatchObject({
      source: 'jev',
      dirty: 0,
    })
  })

  it('keeps a filtered expense for manual review without retrying or teaching a mapping', async () => {
    const entry = await add('example.com')
    server.classify = () => ({
      category: null, status: 'needs_review', source: null, confidence: null, mapping: null,
    })
    await syncNow()
    await syncNow()
    expect(server.classifyCalls).toHaveLength(1)
    expect(server.entries.get(entry.id)?.row).toMatchObject({
      item: entry.item, category: null, status: 'needs_review', source: 'user',
    })
    expect(await db.item_mappings.count()).toBe(0)
    await setCategory(entry.id, 'Shopping')
    await syncNow()
    expect(server.entries.get(entry.id)?.row).toMatchObject({ status: 'ok', category: 'Shopping' })
    expect(server.classifyCalls).toHaveLength(1)
  })

  it('stores a needs_review suggestion', async () => {
    const entry = await add('mystery')
    server.classify = () => ({
      ...found('Other')(),
      confidence: 0.4,
      status: 'needs_review',
    })
    await syncNow()
    expect(await local(entry.id)).toMatchObject({
      category: 'Other',
      confidence: 0.4,
      status: 'needs_review',
    })
  })

  it('asks for at most 50 items', async () => {
    for (let i = 0; i < 60; i++) await add(`item ${i}`)
    server.classify = found('Food')
    await syncNow()
    expect(server.classifyCalls).toHaveLength(50)
  })

  it('pushes an edit made during classification before classifying further', async () => {
    for (let i = 0; i < 5; i++) await add(`item ${i}`)
    server.classify = found('Food')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    let late: string | undefined
    let callsBeforePush: number | undefined
    server.during = async (path, call) => {
      if (path === '/api/v1/classify' && call === 1) {
        late = (await add('late')).id
        requestSync()
        await vi.advanceTimersByTimeAsync(1500)
      } else if (late && server.entries.has(late)) {
        callsBeforePush ??= server.classifyCalls.length
      }
    }

    await syncNow()

    expect(callsBeforePush).toBe(1)
    expect(server.classifyCalls).toHaveLength(6)
    expect([...server.entries.values()].map((e) => e.row.status)).toEqual(Array(6).fill('ok'))
  })

  it.each([
    ['pending answers', () => undefined],
    ['server errors', () => new Response('', { status: 500 })],
  ])('stops after 3 consecutive %s', async (_, answer) => {
    for (let i = 0; i < 6; i++) await add(`item ${i}`)
    server.during = (path) => (path === '/api/v1/classify' ? answer() : undefined)
    await syncNow()
    expect(server.classifyCalls).toHaveLength(3)
  })

  it('does not stop for failures that are followed by successes', async () => {
    for (let i = 0; i < 9; i++) await add(`item ${i}`)
    // Two failures, then a success, three times over.
    server.during = (path, call) =>
      path === '/api/v1/classify' && call % 3 === 0 ? Response.json(found('Food')()) : undefined
    await syncNow()
    expect(server.classifyCalls).toHaveLength(9)
    expect([...server.entries.values()].filter((e) => e.row.status === 'ok')).toHaveLength(3)
  })

  it('does not let items which always fail starve the others', async () => {
    const at = (day: number) => `2026-03-0${day}T00:00:00.000Z`
    const good = remote({ item: 'good', status: 'pending', updated_at: at(1) })
    const bad = [2, 3, 4, 5].map((day) =>
      remote({ item: `bad ${day}`, status: 'pending', updated_at: at(day) }),
    )
    await db.entries.bulkAdd([good, ...bad].map((e) => ({ ...e, dirty: 1 as const })))
    server.classify = (item) =>
      item === 'good' ? found('Food')() : { category: null, status: 'pending' }

    // Each run reaches the good item with probability at least 3/5.
    for (let run = 0; run < 40 && (await local(good.id))?.status === 'pending'; run++) {
      await syncNow()
    }

    expect(await local(good.id)).toMatchObject({ status: 'ok' })
  })

  it('does not replace a user mapping with a later classify result', async () => {
    const entry = await add('coffee')
    server.classify = () => ({
      ...found('Food')(),
      mapping: {
        item: 'coffee',
        category: 'Food',
        source: 'jev',
        updated_at: '2099-01-01T00:00:00.000Z',
      },
    })
    server.during = async (path) => {
      if (path === '/api/v1/classify') await setCategory(entry.id, 'Other')
    }

    await syncNow()

    expect(await db.item_mappings.get('coffee')).toMatchObject({
      category: 'Other',
      source: 'user',
    })
  })

  it('ignores a result for an entry that changed or was deleted meanwhile', async () => {
    const changed = await add('one')
    const removed = await add('two')
    const chosen = await add('three')
    server.classify = found('Food')
    server.during = async (path, call) => {
      if (path !== '/api/v1/classify' || call !== 1) return
      await updateEntry(changed.id, { item: 'renamed' })
      await deleteEntry(removed.id)
      await setCategory(chosen.id, 'Other')
    }

    await syncNow()

    expect(await local(changed.id)).toMatchObject({
      item: 'renamed',
      status: 'pending',
    })
    expect(await local(removed.id)).toMatchObject({
      category: null,
      deleted: 1,
    })
    expect(await local(chosen.id)).toMatchObject({ category: 'Other' })
  })

  it('leaves entries pending when classify fails, after backing them up', async () => {
    const entry = await add('coffee')
    server.during = (path) =>
      path === '/api/v1/classify' ? new Response('', { status: 500 }) : undefined
    expect(await syncNow()).toMatchObject({ status: 'error', error: 'server' })
    expect(await local(entry.id)).toMatchObject({
      status: 'pending',
      dirty: 0,
    })
    expect(await getMeta('last_backup_at')).toBeDefined()
  })

  it('preserves a remote deletion made after a classification but before its batch is written', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-10T12:00:00Z') })
    await add('tea')
    await add('coffee')
    let deletedId = ''
    server.classify = found('Food')
    const deletedAt = '2026-03-10T12:00:02.000Z'
    server.during = (path, call) => {
      if (path !== '/api/v1/classify') return
      if (call === 1) {
        vi.setSystemTime(new Date('2026-03-10T12:00:01Z'))
      } else {
        // The other phone deletes whichever item was classified first.
        const first = server.syncs[0].changes.entries.find((e) => e.item === server.classifyCalls[0].item)!
        deletedId = first.id
        server.put({ ...first, deleted: 1, updated_at: deletedAt })
        vi.setSystemTime(new Date('2026-03-10T12:00:03Z'))
      }
    }

    expect((await syncNow()).status).toBe('ok')
    expect(server.entries.get(deletedId)?.row.deleted).toBe(1)
    expect(await local(deletedId)).toMatchObject({ deleted: 1, updated_at: deletedAt, dirty: 0 })
  })

  it.each([
    [429, 'busy'],
    [401, 'unauthorized'],
    [0, 'unreachable'],
  ])('stops after a terminal failure (%i) even after an earlier server error', async (status, error) => {
    for (let i = 0; i < 3; i++) await add(`item ${i}`)
    server.classify = found('Food')
    server.during = (path, call) => {
      if (path !== '/api/v1/classify') return
      if (call === 1) return new Response('', { status: 500 })
      if (call === 3) {
        if (status === 0) throw new TypeError('offline')
        return new Response('', { status })
      }
    }

    expect(await syncNow()).toMatchObject({ status: 'error', error })
    expect(server.syncs).toHaveLength(1)
    expect(await db.entries.where('dirty').equals(1).toArray()).toMatchObject([{ category: 'Food' }])
  })

  it('batches classification writes and still persists results received before a failure', async () => {
    for (let i = 0; i < 12; i++) await add(`item ${i}`)
    server.classify = found('Food')
    server.during = (path, call) =>
      path === '/api/v1/classify' && call === 11 ? new Response('', { status: 429 }) : undefined
    const txSpy = vi.spyOn(db, 'transaction')
    try {
      expect(await syncNow()).toMatchObject({ status: 'error', error: 'busy' })
    } finally {
      txSpy.mockRestore()
    }

    // First 8 flush in one batch, items 9-10 flush on exit after item 11 aborts the loop.
    const classified = (await db.entries.toArray()).filter((e) => e.status === 'ok')
    expect(classified).toHaveLength(10)
    // Does not hammer the server with a follow-up exchange after a 429 rate-limit failure.
    expect(server.syncs).toHaveLength(1)
    // Far fewer write transactions than the 10 individual classifications.
    const rwCalls = txSpy.mock.calls.filter(([mode]) => mode === 'rw')
    expect(rwCalls.length).toBeLessThanOrEqual(4)
  })

  it('aborts a hanging sync immediately when going offline without running a queued retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise((_resolve, reject) => {
            init.signal?.addEventListener('abort', () => reject(new Error('aborted')))
          }),
      ),
    )
    const run = syncNow()
    void syncNow() // Queues a follow-up pass.
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1), { interval: 0 })
    abortSync()
    expect(await run).toMatchObject({ status: 'error', error: 'unreachable' })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('cancels a pending debounced requestSync when syncNow runs immediately', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await add('coffee')
    server.classify = found('Food')
    requestSync()
    const run = syncNow()
    await vi.advanceTimersByTimeAsync(2000)
    vi.useRealTimers()
    expect((await run).status).toBe('ok')
    // Only the initial push + post-classify push (no redundant pass from the stale debounce timer).
    expect(server.syncs).toHaveLength(2)
  })
})
