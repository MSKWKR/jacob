import { beforeEach, describe, expect, it } from 'vitest'
import { db } from './db'
import { addEntry, deleteEntry, setCategory } from './entries'
import { exportCsv, exportJson, importJson } from './exporter'
import { resetDb } from './testing'

beforeEach(resetDb)

const add = (item: string, amount = 10) =>
  addEntry({ item, amount, payment_method: null, occurred_on: '2026-03-10' })

describe('CSV', () => {
  it('quotes, neutralizes formulas, starts with a BOM and skips deleted rows', async () => {
    for (const item of ['=SUM(A1)', '+1', '-2', '@x', 'a,"b"', '雞腿\n便當']) await add(item)
    await deleteEntry((await add('gone')).id)

    const bytes = new Uint8Array(await (await exportCsv()).arrayBuffer())
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
    const text = new TextDecoder().decode(bytes)
    expect(
      text.startsWith('occurred_on,item,amount,category,payment_method,status,source,id\r\n'),
    ).toBe(true)
    for (const cell of [
      ",'=SUM(A1),",
      ",'+1,",
      ",'-2,",
      ",'@x,",
      ',"a,""b""",',
      ',"雞腿\n便當",',
    ]) {
      expect(text).toContain(cell)
    }
    expect(text).not.toContain('gone')
  })

  it.each(['\t=1', '\rx'])('neutralizes a leading control character in %j', async (item) => {
    const entry = await add('x')
    await db.entries.update(entry.id, { item })
    expect(await (await exportCsv()).text()).toContain(`'${item}`)
  })
})

describe('JSON', () => {
  it('round trips after a wipe, tombstones and mappings included', async () => {
    await setCategory((await add('coffee')).id, 'Food')
    await deleteEntry((await add('tea')).id)
    await db.entries.toCollection().modify({ dirty: 0 })
    const before = await db.entries.toArray()
    const file = await exportJson()

    await resetDb()
    expect(await importJson(file)).toEqual({ entries: 2, mappings: 1 })

    expect(await db.entries.toArray()).toEqual(before.map((e) => ({ ...e, dirty: 1 })))
    expect(await db.item_mappings.get('coffee')).toMatchObject({ category: 'Food', dirty: 1 })
    expect(await importJson(file)).toEqual({ entries: 0, mappings: 0 })
  })

  it('does not overwrite newer local rows', async () => {
    const entry = await add('coffee')
    const file = await exportJson()
    await setCategory(entry.id, 'Food')
    expect(await importJson(file)).toMatchObject({ entries: 0 })
    expect(await db.entries.get(entry.id)).toMatchObject({ category: 'Food' })
  })

  it.each([
    ['amount', -1],
    ['amount', '10'],
    ['occurred_on', '2026-02-30'],
    ['updated_at', '2026-03-10T00:00:00Z'],
    ['status', 'done'],
    ['deleted', true],
    ['id', 'abc'],
    ['item', 'x'.repeat(501)],
    ['item', ' \u3000 '],
    ['item', '\ud800'],
    ['category', ''],
    ['category', 'c'.repeat(101)],
    ['category', undefined],
    ['dedupe_key', 'k'.repeat(201)],
    ['amount', 1e9],
    ['created_at', '0000-01-01T00:00:00.000Z'],
  ])('rejects the whole file when %s is %j', async (field, value) => {
    await add('coffee')
    await add('tea')
    const data = JSON.parse(await (await exportJson()).text())
    data.entries[1][field] = value
    await resetDb()
    await expect(importJson(new Blob([JSON.stringify(data)]))).rejects.toThrow('Entry 2')
    expect(await db.entries.count()).toBe(0)
  })

  it.each(['nonsense', '{"app":"other"}', '{"app":"jacob","version":2}'])(
    'rejects %s',
    async (text) => {
      await expect(importJson(new Blob([text]))).rejects.toThrow()
    },
  )
})
