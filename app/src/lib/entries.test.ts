import { beforeEach, describe, expect, it, vi } from 'vitest'
import { daysSinceBackup, getBackupStatus, isStale } from './backupStatus'
import { db, setMeta } from './db'
import { addEntry, deleteEntry, setCategory, updateEntry } from './entries'
import { dirtyCount, entriesForMonth, needsReview, recentEntries, spendingOverview, summaryForMonth } from './queries'
import { getCategories, getLastPaymentMethod, getSettings, saveSettings } from './settings'
import { resetDb } from './testing'
import { ValidationError } from './validate'

beforeEach(resetDb)

const add = (item: string, occurred_on = '2026-03-10', amount = 10) =>
  addEntry({ item, amount, payment_method: 'cash', occurred_on })

describe('entries', () => {
  it('uses the synced category list for summaries without rewriting entries', async () => {
    const entry = await add('Coffee')
    await setCategory(entry.id, 'Cafe')
    await setMeta('categories', ['Cafe'])
    expect((await summaryForMonth('2026-03')).by_category[0].category).toBe('Cafe')
    await setMeta('categories', ['Food'])
    expect((await summaryForMonth('2026-03')).by_category[0].category).toBeNull()
    expect((await db.entries.get(entry.id))?.category).toBe('Cafe')
  })

  it('saves pending without a mapping and validates input', async () => {
    const entry = await add('Coffee')
    expect(entry).toMatchObject({ status: 'pending', category: null, dirty: 1, deleted: 0 })
    expect(entry.id).toMatch(/^[0-9a-f-]{36}$/)
    await expect(add('  ')).rejects.toThrow('item')
    await expect(add('x', '2026-02-30')).rejects.toThrow('date')
    await expect(add('x', '2026-03-01', 0)).rejects.toThrow('amount')
    expect(await db.entries.count()).toBe(1)
  })

  it('commits a changed payment preference together with the entry, once', async () => {
    await add('Coffee')
    expect((await getSettings()).lastPaymentMethod).toBe('cash')
    const failWrite = () => { throw new Error('Preference write failed') }
    db.meta.hook('updating', failWrite)
    try {
      await add('Tea') // Unchanged preference needs no write.
      await expect(addEntry({ item: 'Cake', amount: 30, payment_method: 'card' }))
        .rejects.toThrow('Preference write failed')
    } finally {
      db.meta.hook('updating').unsubscribe(failWrite)
    }
    expect(await db.entries.count()).toBe(2)
    expect((await getSettings()).lastPaymentMethod).toBe('cash')
  })

  it('enforces the server field limits with a typed error', async () => {
    const long = '\u{20000}'.repeat(500)
    const entry = await add(long)
    for (const item of [`${long}x`, '\u3000', 'a\ud800']) {
      await expect(add(item)).rejects.toMatchObject({ field: 'item' })
      await expect(updateEntry(entry.id, { item })).rejects.toBeInstanceOf(ValidationError)
    }
    for (const amount of [0, -1, 1e9, NaN, Infinity]) {
      await expect(updateEntry(entry.id, { amount })).rejects.toMatchObject({ field: 'amount' })
    }
    for (const occurred_on of ['2026-02-29', '0000-01-01', '2026-1-1']) {
      await expect(updateEntry(entry.id, { occurred_on })).rejects.toMatchObject({
        field: 'occurred_on',
      })
    }
    for (const category of ['', 'c'.repeat(101), '\udc00']) {
      await expect(setCategory(entry.id, category)).rejects.toMatchObject({ field: 'category' })
    }
    expect(await db.entries.toArray()).toEqual([entry])
    expect(await db.item_mappings.count()).toBe(0)
    await setCategory(entry.id, 'c'.repeat(100))
  })

  it('setCategory teaches the mapping and resolves the same normalized item', async () => {
    const first = await add('Coffee')
    const same = await add('ＣＯＦＦＥＥ')
    const gone = await add('coffee')
    await deleteEntry(gone.id)
    const other = await add('tea')
    await setCategory(first.id, 'Food')

    expect(await db.entries.get(same.id)).toMatchObject({ category: 'Food', status: 'ok' })
    expect(await db.entries.get(gone.id)).toMatchObject({ category: null, deleted: 1 })
    expect(await db.entries.get(other.id)).toMatchObject({ status: 'pending' })
    expect(await db.item_mappings.get('coffee')).toMatchObject({ source: 'user', dirty: 1 })
    expect(await add(' coffee ')).toMatchObject({ category: 'Food', status: 'ok', source: 'user' })
  })

  it('ignores a mapping whose category is no longer offered', async () => {
    await setCategory((await add('gym')).id, 'Health')
    await setMeta('categories', ['Food'])
    expect(await add('gym')).toMatchObject({ status: 'pending', category: null })
  })

  it('re-runs the lookup when the item changes without a category', async () => {
    await setCategory((await add('bento')).id, 'Food')
    const entry = await add('thing')
    expect(await updateEntry(entry.id, { item: 'Bento' })).toMatchObject({
      category: 'Food',
      status: 'ok',
    })
    expect(await updateEntry(entry.id, { item: 'unknown' })).toMatchObject({
      category: null,
      status: 'pending',
    })
    await updateEntry(entry.id, { category: 'Other' })
    expect(await updateEntry(entry.id, { item: 'UNKNOWN', amount: 5 })).toMatchObject({
      category: 'Other',
      amount: 5,
    })
  })

  it('always moves updated_at forward, even past a clock that was ahead', async () => {
    const entry = await add('a')
    await db.entries.update(entry.id, { updated_at: '2099-01-01T00:00:00.000Z', dirty: 0 })
    await deleteEntry(entry.id)
    expect(await db.entries.get(entry.id)).toMatchObject({
      updated_at: '2099-01-01T00:00:00.001Z',
      deleted: 1,
      dirty: 1,
    })
    await expect(deleteEntry(entry.id)).rejects.toThrow()
  })
})

describe('queries', () => {
  it('pages recent entries with whole-day totals', async () => {
    await add('a', '2026-03-09', 1)
    await add('b', '2026-03-10', 2)
    await add('c', '2026-03-10', 4)
    await add('d', '2026-03-11', 8)
    await deleteEntry((await add('e', '2026-03-11', 16)).id)

    const page = await recentEntries(2)
    expect(page.entries.map((e) => e.occurred_on)).toEqual(['2026-03-11', '2026-03-10'])
    expect(page.dayTotals).toEqual({ '2026-03-11': 8, '2026-03-10': 6 })
    expect(page.hasMore).toBe(true)
    expect(await recentEntries(4)).toMatchObject({ hasMore: false })
  })

  it('filters before pagination and only totals matching live entries', async () => {
    await add('Tea', '2026-03-10', 35)
    await add('Tea', '2026-03-10', 40)
    await add('Coffee', '2026-03-11', 90)
    await deleteEntry((await add('Tea', '2026-03-10', 10)).id)
    const page = await recentEntries(1, (entry) => entry.item === 'Tea')
    expect(page.entries).toHaveLength(1)
    expect(page.entries[0].item).toBe('Tea')
    expect(page.dayTotals).toEqual({ '2026-03-10': 75 })
    expect(page.hasMore).toBe(true)
  })

  it('totals today and the matching previous-month period while ignoring deleted rows', async () => {
    await add('Earlier prev', '2026-02-01', 100)
    await add('On cutoff', '2026-02-15', 50.25)
    await add('After cutoff', '2026-02-16', 999)
    await deleteEntry((await add('Deleted prev', '2026-02-10', 400)).id)
    await add('Earlier this month', '2026-03-01', 300)
    await add('Today A', '2026-03-15', 0.1)
    await add('Today B', '2026-03-15', 0.2)
    await deleteEntry((await add('Deleted today', '2026-03-15', 80)).id)

    expect(await spendingOverview('2026-03-15')).toEqual({
      todayTotal: 0.3,
      prevPeriodTotal: 150.25,
    })
    // Month-end clamps to the previous month's last day (Feb 28 includes Feb 16).
    expect(await spendingOverview('2026-03-31')).toEqual({
      todayTotal: 0,
      prevPeriodTotal: 1149.25,
    })
  })

  it('reads a month, the review list and the dirty count', async () => {
    const a = await add('a', '2026-02-28')
    const b = await add('b', '2026-03-31')
    await db.entries.update(b.id, { status: 'needs_review' })
    expect((await entriesForMonth('2026-03')).map((e) => e.id)).toEqual([b.id])
    expect((await needsReview()).map((e) => e.id)).toEqual([b.id])
    await setCategory(a.id, 'Food')
    expect(await dirtyCount()).toBe(3)
  })
})

describe('settings', () => {
  it('stores settings and falls back to bundled categories', async () => {
    expect(await getLastPaymentMethod()).toBeNull()
    await saveSettings({ lastPaymentMethod: 'cod' })
    expect(await getLastPaymentMethod()).toBe('cod')
    expect(await getSettings()).toEqual({
      token: '',
      refreshToken: '',
      tokenExpiresAt: 0,
      ledger: null,
      email: null,
      emailVerified: false,
      lastPaymentMethod: 'cod',
    })
    expect(await getCategories()).toContain('Food')
  })
})

describe('backup status', () => {
  const now = new Date('2026-03-10T00:00:00.000Z')
  const exactly3 = '2026-03-07T00:00:00.000Z'
  const over3 = '2026-03-06T23:59:59.999Z'

  it('is stale after more than 3 days', () => {
    expect(isStale(exactly3, null, now)).toBe(false)
    expect(isStale(over3, null, now)).toBe(true)
    expect(isStale(null, over3, now)).toBe(true)
    expect(isStale(exactly3, over3, now)).toBe(false)
    expect(isStale(null, null, now)).toBe(false)
    expect(daysSinceBackup(over3, null, now)).toBe(3)
    expect(daysSinceBackup(null, null, now)).toBeNull()
  })

  it('uses the oldest entry when never backed up', async () => {
    const entry = await add('a')
    await add('b')
    await db.entries.update(entry.id, { created_at: over3 })
    expect(await getBackupStatus(now)).toEqual({ lastBackupAt: null, days: 3, stale: true })
  })

  it('skips scanning entries once a backup timestamp is recorded', async () => {
    await add('a')
    await setMeta('last_backup_at', exactly3)
    const eachSpy = vi.spyOn(db.entries, 'each')
    try {
      expect(await getBackupStatus(now)).toEqual({ lastBackupAt: exactly3, days: 3, stale: false })
      expect(eachSpy).not.toHaveBeenCalled()
    } finally {
      eachSpy.mockRestore()
    }
  })
})
