import { beforeEach, describe, expect, it } from 'vitest'
import {
  commitCsvImport,
  decodeCsvBytes,
  defaultCategoryMap,
  defaultPaymentMap,
  detectColumns,
  extractDistinctValues,
  guessCsvCategory,
  guessCsvPayment,
  loadExistingDedupeSets,
  parseCsvAmount,
  parseCsvDate,
  parseCsvPreview,
  readCsvTable,
} from './csvImport'
import { db } from './db'
import { addEntry, setCategory } from './entries'
import { resetDb } from './testing'

const CATEGORIES = [
  'Food',
  'Transportation',
  'Clothes',
  'Electronics',
  'Entertainment',
  'Shopping',
  'Housing',
  'Utilities',
  'Health',
  'Education',
  'Other',
]

beforeEach(resetDb)

describe('csvImport decoding & parsing', () => {
  it('decodes UTF-8 BOM, UTF-16 LE BOM, and Big5 bytes', () => {
    const utf8 = new TextEncoder().encode('\uFEFF日期,品項,金額\n2026-03-01,咖啡,85')
    expect(decodeCsvBytes(utf8.buffer)).toBe('日期,品項,金額\n2026-03-01,咖啡,85')

    // UTF-16 LE BOM + "a,b"
    const utf16 = Uint8Array.from([0xff, 0xfe, 0x61, 0x00, 0x2c, 0x00, 0x62, 0x00])
    expect(decodeCsvBytes(utf16.buffer)).toBe('a,b')

    // Big5 bytes for "日期,品項,金額" (A4E9 B4C1 , AB7E B6B5 , AAF7 C342)
    const big5 = Uint8Array.from([
      0xa4, 0xe9, 0xb4, 0xc1, 0x2c, 0xab, 0x7e, 0xb6, 0xb5, 0x2c, 0xaa, 0xf7, 0xc3, 0x42,
    ])
    expect(decodeCsvBytes(big5.buffer)).toBe('日期,品項,金額')
  })

  it('skips leading summary rows and detects semicolon/tab delimiters and quoted newlines', () => {
    const csv = [
      'My Expense Report',
      'Total: 500',
      'Date;Item;Amount',
      '2026-03-01;"Lunch, ""Special""\nwith tea";120',
      '2026-03-02;Metro;25',
    ].join('\n')
    const table = readCsvTable(csv)
    expect(table.delimiter).toBe(';')
    expect(table.headers).toEqual(['Date', 'Item', 'Amount'])
    expect(table.records).toHaveLength(2)
    expect(table.records[0].cells[1]).toBe('Lunch, "Special"\nwith tea')
  })

  it('parses ISO, Chinese, ROC, and ambiguous day/month dates', () => {
    expect(parseCsvDate('2026/3/5 下午 2:30', 'auto')).toEqual({ kind: 'ok', iso: '2026-03-05' })
    expect(parseCsvDate('2026年03月05日', 'auto')).toEqual({ kind: 'ok', iso: '2026-03-05' })
    expect(parseCsvDate('20260305', 'auto')).toEqual({ kind: 'ok', iso: '2026-03-05' })
    expect(parseCsvDate('115/03/21', 'auto')).toEqual({ kind: 'ok', iso: '2026-03-21' })
    expect(parseCsvDate('民國114年12月25日', 'auto')).toEqual({ kind: 'ok', iso: '2025-12-25' })
    expect(parseCsvDate('25/03/2026', 'auto')).toEqual({ kind: 'ok', iso: '2026-03-25' })
    expect(parseCsvDate('03/04/2026', 'auto')).toEqual({ kind: 'ambiguous' })
    expect(parseCsvDate('03/04/2026', 'mdy')).toEqual({ kind: 'ok', iso: '2026-03-04' })
    expect(parseCsvDate('03/04/2026', 'dmy')).toEqual({ kind: 'ok', iso: '2026-04-03' })
  })

  it('parses amounts with currencies, commas, full-width digits, and negatives', () => {
    expect(parseCsvAmount('NT$ 1,250')).toBe(1250)
    expect(parseCsvAmount('９０元')).toBe(90)
    expect(parseCsvAmount('(320.5)')).toBe(-320.5)
    expect(parseCsvAmount('−45.25')).toBe(-45.25)
    expect(parseCsvAmount('N/A')).toBeNull()
  })

  it('guesses common Taiwanese and English categories and payment methods', () => {
    expect(guessCsvCategory('早餐', CATEGORIES)).toBe('Food')
    expect(guessCsvCategory('交通費', CATEGORIES)).toBe('Transportation')
    expect(guessCsvCategory('水電帳單', CATEGORIES)).toBe('Utilities')
    expect(guessCsvCategory('XYZ未知', CATEGORIES)).toBeNull()

    expect(guessCsvPayment('現金')).toBe('cash')
    expect(guessCsvPayment('玉山信用卡')).toBe('card')
    expect(guessCsvPayment('超商取貨付款')).toBe('cod')
    expect(guessCsvPayment('郵局帳戶')).toBeNull()
  })
})

describe('csvImport preview and commit', () => {
  it('handles third-party Chinese CSV with income skipping, category fallback, and dedupe on re-import', async () => {
    const csv = [
      '日期,收支,分類,備註,金額 (TWD),帳戶',
      '2026/03/01,支出,早餐,蛋餅,65,現金',
      '2026/03/01,支出,早餐,蛋餅,65,現金',
      '2026/03/02,支出,午餐,,110,玉山信用卡',
      '2026/03/02,收入,薪資,三月薪水,50000,銀行',
      '2026/03/03,支出,神秘分類,小東西,40,神秘帳戶',
    ].join('\n')

    const table = readCsvTable(csv)
    const columns = detectColumns(table.headers)
    expect(columns).toEqual({
      date: 0,
      type: 1,
      category: 2,
      item: 3,
      amount: 4,
      payment: 5,
    })

    const rawCats = extractDistinctValues(table, columns.category)
    const rawPays = extractDistinctValues(table, columns.payment)
    const preview = parseCsvPreview(table, {
      columns,
      dateOrder: 'auto',
      categoryMap: defaultCategoryMap(rawCats, CATEGORIES),
      paymentMap: defaultPaymentMap(rawPays),
      categories: CATEGORIES,
    })

    // 4 expense rows (including two identical 蛋餅 rows on the same day, plus blank note falling back to 午餐)
    expect(preview.rows).toHaveLength(4)
    expect(preview.newRows).toHaveLength(4)
    expect(preview.skipCounts.income).toBe(1)
    expect(preview.rows[0].id).not.toBe(preview.rows[1].id)
    expect(preview.rows[2].item).toBe('午餐')
    expect(preview.rows[2].payment_method).toBe('card')
    expect(preview.rows[3].category).toBeNull()

    // Teach a user mapping beforehand to confirm import does not overwrite user mappings
    const manual = await addEntry({ item: '蛋餅', amount: 50, payment_method: 'cash', occurred_on: '2026-02-28' })
    await setCategory(manual.id, 'Other')

    const result = await commitCsvImport(preview)
    expect(result).toEqual({ imported: 4, duplicates: 0, skipped: 1, mappings: 1 })

    const mapping = await db.item_mappings.get('蛋餅')
    expect(mapping?.category).toBe('Other')
    expect(mapping?.source).toBe('user')

    const entries = await db.entries.toArray()
    const importedPending = entries.find((e) => e.item === '小東西')
    expect(importedPending?.status).toBe('pending')
    expect(importedPending?.source).toBe('import')

    // Re-importing the exact same CSV detects all 4 as duplicates
    const existing = await loadExistingDedupeSets()
    const secondPreview = parseCsvPreview(
      table,
      {
        columns,
        dateOrder: 'auto',
        categoryMap: defaultCategoryMap(rawCats, CATEGORIES),
        paymentMap: defaultPaymentMap(rawPays),
        categories: CATEGORIES,
      },
      existing.ids,
      existing.dedupeKeys,
    )
    expect(secondPreview.newRows).toHaveLength(0)
    expect(secondPreview.duplicateCount).toBe(4)
  })

  it('imports only negative amounts when no type column exists and both signs are present', () => {
    const csv = [
      'Date,Description,Amount',
      '2026-03-01,Coffee,-85',
      '2026-03-02,Salary,50000',
      '2026-03-03,Book,-320',
    ].join('\n')
    const table = readCsvTable(csv)
    const columns = detectColumns(table.headers)
    const preview = parseCsvPreview(table, {
      columns,
      dateOrder: 'auto',
      categoryMap: {},
      paymentMap: {},
      categories: CATEGORIES,
    })
    expect(preview.hasSignedMix).toBe(true)
    expect(preview.rows.map((r) => [r.item, r.amount])).toEqual([
      ['Coffee', 85],
      ['Book', 320],
    ])
    expect(preview.skipCounts.positive_in_signed).toBe(1)
  })
})
