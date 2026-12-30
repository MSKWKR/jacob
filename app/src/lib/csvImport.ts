import { bumpIso, nowIso } from './dates'
import { db } from './db'
import { entryIdFromDedupeKey, sha256Hex } from './importIds'
import { t } from './locale'
import { normalize } from './normalize'
import { getCategories } from './settings'
import { UserError } from './userError'
import type { PaymentMethod, StoredEntry } from './types'
import { isExpenseDate, isValidAmount, isValidItem, MAX_ITEM } from './validate'

const MAX_CSV_BYTES = 20 * 1024 * 1024
const DELIMITERS = [',', ';', '\t'] as const

export type DateOrder = 'auto' | 'mdy' | 'dmy'

export interface CsvColumnMap {
  date: number | null
  item: number | null
  amount: number | null
  category: number | null
  payment: number | null
  type: number | null
}

export interface CsvTable {
  headers: string[]
  records: { line: number; cells: string[] }[]
  delimiter: string
}

export type SkipReason =
  | 'extra_fields'
  | 'income'
  | 'unknown_type'
  | 'invalid_date'
  | 'ambiguous_date'
  | 'empty_item'
  | 'item_too_long'
  | 'invalid_amount'
  | 'amount_range'
  | 'positive_in_signed'

export interface ParsedCsvRow {
  line: number
  occurred_on: string
  item: string
  key: string
  amount: number
  rawCategory: string
  category: string | null
  rawPayment: string
  payment_method: PaymentMethod | null
  dedupe_key: string
  id: string
}

export interface CsvPreview {
  rows: ParsedCsvRow[]
  newRows: ParsedCsvRow[]
  duplicateCount: number
  readCount: number
  skipped: { line: number; reason: SkipReason; detail?: string }[]
  skipCounts: Partial<Record<SkipReason, number>>
  ambiguousDateCount: number
  hasSignedMix: boolean
  rawCategories: string[]
  rawPayments: string[]
}

export interface CsvImportOptions {
  columns: CsvColumnMap
  dateOrder: DateOrder
  categoryMap: Record<string, string | null>
  paymentMap: Record<string, PaymentMethod | null>
  categories: string[]
}

/** Formats numbers like Python's `float.__repr__` for integers and standard decimals so CLI and app dedupe keys match. */
function pythonFloatRepr(amount: number): string {
  return Number.isInteger(amount) ? `${amount}.0` : String(amount)
}

// --- Decoding and CSV table parsing ---------------------------------------------------------

export function decodeCsvBytes(buffer: ArrayBuffer): string {
  if (buffer.byteLength > MAX_CSV_BYTES) {
    throw new UserError(
      t('This CSV file is too large (over 20 MB).', '這個 CSV 檔案太大（超過 20 MB）。'),
    )
  }
  const bytes = new Uint8Array(buffer)
  if (bytes.length === 0) {
    throw new UserError(t('This file is empty.', '這個檔案是空的。'))
  }

  let text: string
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    text = new TextDecoder('utf-16le').decode(bytes)
  } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    text = new TextDecoder('utf-16be').decode(bytes)
  } else {
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      try {
        text = new TextDecoder('big5', { fatal: false }).decode(bytes)
      } catch {
        text = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      }
    }
  }

  if (!text || text.includes('\0')) {
    throw new UserError(
      t('Cannot read this file as CSV text.', '無法將此檔案讀取為 CSV 文字。'),
    )
  }
  return text.replace(/^\uFEFF/, '')
}

function parseRecords(text: string, delimiter: string): { line: number; cells: string[] }[] {
  const records: { line: number; cells: string[] }[] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let line = 1
  let rowStartLine = 1

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\r') {
          if (text[i + 1] === '\n') i++
          line++
          cell += '\n'
        } else if (ch === '\n') {
          line++
          cell += '\n'
        } else {
          cell += ch
        }
      }
      continue
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ''
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((value) => value.trim() !== '')) {
        records.push({ line: rowStartLine, cells: row })
      }
      row = []
      cell = ''
      line++
      rowStartLine = line
    } else {
      cell += ch
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    if (row.some((value) => value.trim() !== '')) {
      records.push({ line: rowStartLine, cells: row })
    }
  }

  if (inQuotes) {
    throw new UserError(t('Unclosed quote in CSV file.', 'CSV 檔案中有未閉合的引號。'))
  }
  return records
}

function holdsDate(cells: string[]): boolean {
  return cells.some((cell) => parseCsvDate(cell, 'auto').kind !== 'invalid')
}

function skipSummaryRows(
  records: { line: number; cells: string[] }[],
): { line: number; cells: string[] }[] {
  const counts = new Map<number, number>()
  for (const record of records) {
    counts.set(record.cells.length, (counts.get(record.cells.length) ?? 0) + 1)
  }
  let width = 0
  for (const [len, count] of counts) {
    if (count > 1 && len > width) width = len
  }
  if (records.length === 0 || records[0].cells.length >= width) return records
  const start = records.findIndex((record) => record.cells.length >= width)
  if (start <= 0) return records
  return holdsDate(records[start].cells) ? records : records.slice(start)
}

export function readCsvTable(text: string): CsvTable {
  let best: {
    score: [number, number]
    delimiter: string
    records: { line: number; cells: string[] }[]
  } | null = null
  let firstError: unknown = null

  for (const delimiter of DELIMITERS) {
    try {
      const records = skipSummaryRows(parseRecords(text, delimiter))
      if (records.length === 0) {
        throw new UserError(t('This file is empty.', '這個檔案是空的。'))
      }
      const width = records[0].cells.length
      const even = records.slice(0, 50).filter((r) => r.cells.length === width).length
      const score: [number, number] = [width, even]
      if (
        width > 1 &&
        (!best ||
          score[0] > best.score[0] ||
          (score[0] === best.score[0] && score[1] > best.score[1]))
      ) {
        best = { score, delimiter, records }
      }
    } catch (error) {
      firstError ??= error
    }
  }

  if (!best) {
    if (firstError instanceof Error) throw firstError
    throw new UserError(
      t(
        'No columns found. Expected a comma, semicolon, or tab-separated CSV.',
        '找不到欄位。請確認檔案是以逗號、分號或 Tab 分隔的 CSV。',
      ),
    )
  }

  const headers = best.records[0].cells.map((header, index) => header.trim() || t(`Column ${index + 1}`, `第 ${index + 1} 欄`))
  return { headers, records: best.records.slice(1), delimiter: best.delimiter }
}

// --- Column, date, amount, category & payment detection -------------------------------------

const HEADER_ALIASES: Record<keyof CsvColumnMap, readonly (readonly string[])[]> = {
  date: [
    ['date', 'occurred_on', '日期', '消費日期', '交易日期', '記帳日期', '入帳日期'],
    ['時間', 'datetime', 'time', 'timestamp'],
  ],
  item: [
    ['item', 'name', 'description', 'title', '項目', '品名', '品項', '名稱', '商品', '摘要', '商家', '店家'],
    ['備註', 'note', 'notes', 'memo', '說明'],
  ],
  amount: [['amount', '金額', 'price', 'cost', '價格', '花費', '支出金額', '金額(twd)', '台幣']],
  category: [['category', '類別', '分類', '主分類', '子分類', '項目分類']],
  payment: [
    ['payment', 'payment method', 'payment_method', 'account', '帳戶', '付款方式', '支付方式', '帳號', '錢包'],
  ],
  type: [['type', '收支', '類型', '收支類型', '收/支', '交易類型', '性質']],
}

const UNIT_SUFFIX = /\s*\([^()]*\)$/

export function detectColumns(headers: string[]): CsvColumnMap {
  const loose = headers.map((header) => normalize(header).replace(UNIT_SUFFIX, ''))
  const result: CsvColumnMap = {
    date: null,
    item: null,
    amount: null,
    category: null,
    payment: null,
    type: null,
  }
  const used = new Set<number>()

  for (const field of ['date', 'item', 'amount', 'category', 'payment', 'type'] as const) {
    for (const tier of HEADER_ALIASES[field]) {
      const matches = loose
        .map((name, index) => (tier.includes(name) && !used.has(index) ? index : -1))
        .filter((index) => index >= 0)
      if (matches.length === 1) {
        result[field] = matches[0]
        used.add(matches[0])
        break
      }
      if (matches.length > 1) break
    }
  }
  return result
}

const TIME_SUFFIX =
  '(?:(?:\\s+|T)(?:(?:上午|下午)\\s*)?\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?(?:Z|\\s*[AaPp][Mm])?)?'

const ISO_PATTERNS = [
  new RegExp(`^(\\d{4})-(\\d{1,2})-(\\d{1,2})${TIME_SUFFIX}$`),
  new RegExp(`^(\\d{4})/(\\d{1,2})/(\\d{1,2})${TIME_SUFFIX}$`),
  new RegExp(`^(\\d{4})\\.(\\d{1,2})\\.(\\d{1,2})${TIME_SUFFIX}$`),
  new RegExp(`^(\\d{4})(\\d{2})(\\d{2})${TIME_SUFFIX}$`),
  new RegExp(`^(\\d{4})年\\s*(\\d{1,2})月\\s*(\\d{1,2})日${TIME_SUFFIX}$`),
]

// ROC (民國) years such as 115/03/21 or 民國115年3月21日
const ROC_PATTERNS = [
  new RegExp(`^(?:民國\\s*)?(\\d{2,3})[/.\\-](\\d{1,2})[/.\\-](\\d{1,2})${TIME_SUFFIX}$`),
  new RegExp(`^(?:民國\\s*)?(\\d{2,3})年\\s*(\\d{1,2})月\\s*(\\d{1,2})日${TIME_SUFFIX}$`),
]

const DAY_MONTH_PATTERN = new RegExp(`^(\\d{1,2})([/.-])(\\d{1,2})\\2(\\d{2}|\\d{4})${TIME_SUFFIX}$`)

function buildIsoDate(year: number, month: number, day: number): string | null {
  if (year < 1000 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31) return null
  const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  return isExpenseDate(iso) ? iso : null
}

export type DateParseResult =
  | { kind: 'ok'; iso: string }
  | { kind: 'ambiguous' }
  | { kind: 'invalid' }

export function parseCsvDate(raw: string, order: DateOrder): DateParseResult {
  const value = raw.normalize('NFKC').trim()
  if (!value) return { kind: 'invalid' }

  for (const pattern of ISO_PATTERNS) {
    const match = pattern.exec(value)
    if (match) {
      const iso = buildIsoDate(Number(match[1]), Number(match[2]), Number(match[3]))
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
  }

  for (const pattern of ROC_PATTERNS) {
    const match = pattern.exec(value)
    if (match) {
      const rocYear = Number(match[1])
      if (rocYear >= 70 && rocYear <= 250) {
        const iso = buildIsoDate(rocYear + 1911, Number(match[2]), Number(match[3]))
        if (iso) return { kind: 'ok', iso }
      }
    }
  }

  const dm = DAY_MONTH_PATTERN.exec(value)
  if (dm) {
    const a = Number(dm[1])
    const b = Number(dm[3])
    const rawYear = Number(dm[4])
    const year = dm[4].length === 2 ? 2000 + rawYear : rawYear

    if (order === 'mdy') {
      const iso = buildIsoDate(year, a, b)
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
    if (order === 'dmy') {
      const iso = buildIsoDate(year, b, a)
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
    // Auto mode: unambiguously infer when one component exceeds 12.
    if (a > 12 && b <= 12) {
      const iso = buildIsoDate(year, b, a)
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
    if (b > 12 && a <= 12) {
      const iso = buildIsoDate(year, a, b)
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
    if (a === b) {
      const iso = buildIsoDate(year, a, b)
      return iso ? { kind: 'ok', iso } : { kind: 'invalid' }
    }
    return { kind: 'ambiguous' }
  }

  return { kind: 'invalid' }
}

const CURRENCY_PATTERN = /nt\$|ntd|twd|[$¥€£元圓塊]|\s/gi
const NUMBER_PATTERN = /^(\d{1,3}(,\d{3})+|\d+)(\.\d*)?$|^\.\d+$/

export function parseCsvAmount(raw: string): number | null {
  let text = normalize(raw).replaceAll('\u2212', '-').replace(CURRENCY_PATTERN, '')
  let negative = false
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true
    text = text.slice(1, -1)
  }
  if (text.startsWith('-') || text.startsWith('+')) {
    negative = negative || text.startsWith('-')
    text = text.slice(1)
  }
  if (!NUMBER_PATTERN.test(text)) return null
  const value = Number(text.replaceAll(',', ''))
  if (!Number.isFinite(value)) return null
  return negative ? -value : value
}

const EXPENSE_TYPES = new Set(['支出', 'expense', 'out', 'debit', '消費', '付款', '扣款'])
const INCOME_TYPES = new Set(['收入', 'income', 'in', 'credit', '轉帳', 'transfer', '轉入', '存款', '入帳'])

const CATEGORY_HINTS: Record<string, readonly string[]> = {
  Food: [
    '飲食', '餐', '飲', '食', '早', '午', '晚', '宵夜', '點心', '飲料', '咖啡', '茶', '超市', '生鮮', '買菜',
    'food', 'meal', 'dining', 'drink', 'coffee', 'grocer', 'supermarket', 'snack',
  ],
  Transportation: [
    '交通', '車', '油', '捷運', '公車', '高鐵', '台鐵', '停車', '計程車', 'uber', '機票',
    'transport', 'commute', 'fuel', 'taxi', 'parking', 'bus', 'metro',
  ],
  Clothes: ['衣著', '服', '衣', '鞋', '包', '飾', '洗', 'cloth', 'apparel', 'shoe', 'fashion'],
  Electronics: ['電子產品', '電子', '電腦', '3c', '數位', '手機', '軟體', 'computer', 'electronic', 'gadget', 'tech'],
  Housing: ['居住', '房', '租', '住宅', '管理費', '家具', 'rent', 'hous', 'home'],
  Utilities: ['水電與通訊', '水電', '電費', '水費', '電信', '瓦斯', '網路', '帳單', '電話', 'util', 'bill', 'phone', 'internet'],
  Health: ['健康醫療', '醫', '藥', '健', '看診', '診所', '牙', '健身', '理髮', '美容', 'health', 'medic', 'pharm', 'gym', 'beauty'],
  Education: ['教育', '學', '書', '課', '文具', '補習', 'educat', 'book', 'course', 'tuition'],
  Shopping: ['購物', '購', '日用', '日常', '用品', '生活', '禮', '百貨', '網購', 'shop', 'gift', 'daily'],
  Entertainment: ['娛樂', '娛', '樂', '電影', '遊戲', '旅遊', '旅', '飯店', '展覽', 'entertain', 'movie', 'game', 'fun', 'travel', 'hotel'],
  Other: ['其他', '雜', '手續費', '稅', '捐', 'other', 'misc', 'fee', 'tax'],
}

const HINT_ORDER = [
  'Utilities',
  'Education',
  'Health',
  'Entertainment',
  'Clothes',
  'Electronics',
  'Transportation',
  'Food',
  'Housing',
  'Shopping',
  'Other',
] as const

export function guessCsvCategory(raw: string, categories: string[]): string | null {
  const folded = normalize(raw)
  if (!folded) return null
  for (const name of categories) {
    if (normalize(name) === folded) return name
  }
  for (const name of HINT_ORDER) {
    if (categories.includes(name) && CATEGORY_HINTS[name].some((hint) => folded.includes(hint))) {
      return name
    }
  }
  return null
}

export function guessCsvPayment(raw: string): PaymentMethod | null {
  const folded = normalize(raw)
  if (!folded) return null
  if (folded === 'cash' || folded.includes('現金') || folded === '錢包') return 'cash'
  if (
    folded === 'card' ||
    folded.includes('刷卡') ||
    folded.includes('信用') ||
    folded.includes('金融卡') ||
    folded.includes('簽帳') ||
    folded.includes('credit') ||
    folded.includes('debit') ||
    folded.includes('visa') ||
    folded.includes('master')
  ) {
    return 'card'
  }
  if (folded === 'cod' || folded.includes('貨到付款') || folded.includes('取貨付款')) return 'cod'
  return null
}

// --- Preview and commit ---------------------------------------------------------------------

export function extractDistinctValues(
  table: CsvTable,
  columnIndex: number | null,
): string[] {
  if (columnIndex === null) return []
  const seen = new Set<string>()
  for (const record of table.records) {
    const value = (record.cells[columnIndex] ?? '').trim()
    if (value) seen.add(value)
  }
  return [...seen]
}

export function defaultCategoryMap(
  rawCategories: string[],
  categories: string[],
): Record<string, string | null> {
  const map: Record<string, string | null> = {}
  for (const raw of rawCategories) {
    map[raw] = guessCsvCategory(raw, categories)
  }
  return map
}

export function defaultPaymentMap(rawPayments: string[]): Record<string, PaymentMethod | null> {
  const map: Record<string, PaymentMethod | null> = {}
  for (const raw of rawPayments) {
    map[raw] = guessCsvPayment(raw)
  }
  return map
}

export function parseCsvPreview(
  table: CsvTable,
  options: CsvImportOptions,
  existingIds: ReadonlySet<string> = new Set(),
  existingDedupeKeys: ReadonlySet<string> = new Set(),
): CsvPreview {
  const { columns, dateOrder, categoryMap, paymentMap, categories } = options
  const skipped: { line: number; reason: SkipReason; detail?: string }[] = []
  const skipCounts: Partial<Record<SkipReason, number>> = {}
  const recordSkip = (line: number, reason: SkipReason, detail?: string) => {
    skipped.push({ line, reason, detail })
    skipCounts[reason] = (skipCounts[reason] ?? 0) + 1
  }

  const rawCategories = extractDistinctValues(table, columns.category)
  const rawPayments = extractDistinctValues(table, columns.payment)

  if (columns.date === null || columns.item === null || columns.amount === null) {
    return {
      rows: [],
      newRows: [],
      duplicateCount: 0,
      readCount: table.records.length,
      skipped,
      skipCounts,
      ambiguousDateCount: 0,
      hasSignedMix: false,
      rawCategories,
      rawPayments,
    }
  }

  const cell = (cells: string[], index: number | null) =>
    index !== null && index < cells.length ? cells[index].trim() : ''

  const signed: {
    line: number
    occurred_on: string
    item: string
    key: string
    amount: number
    negative: boolean
    rawCategory: string
    category: string | null
    rawPayment: string
    payment_method: PaymentMethod | null
  }[] = []

  let ambiguousDateCount = 0

  for (const { line, cells } of table.records) {
    if (cells.slice(table.headers.length).some((extra) => extra.trim() !== '')) {
      recordSkip(line, 'extra_fields')
      continue
    }

    if (columns.type !== null) {
      const rawType = cell(cells, columns.type)
      const kind = normalize(rawType)
      if (kind && INCOME_TYPES.has(kind)) {
        recordSkip(line, 'income')
        continue
      }
      if (kind && !EXPENSE_TYPES.has(kind)) {
        recordSkip(line, 'unknown_type', rawType)
        continue
      }
    }

    const parsedDate = parseCsvDate(cell(cells, columns.date), dateOrder)
    if (parsedDate.kind === 'ambiguous') {
      ambiguousDateCount++
      recordSkip(line, 'ambiguous_date')
      continue
    }
    if (parsedDate.kind === 'invalid') {
      recordSkip(line, 'invalid_date')
      continue
    }

    const rawCategory = cell(cells, columns.category)
    // Many bookkeeping apps leave the note/item blank when a category is selected.
    const rawItem = cell(cells, columns.item) || rawCategory
    const key = normalize(rawItem)
    if (!key) {
      recordSkip(line, 'empty_item')
      continue
    }
    if (Array.from(rawItem).length > MAX_ITEM || !isValidItem(rawItem)) {
      recordSkip(line, 'item_too_long')
      continue
    }

    const signedAmount = parseCsvAmount(cell(cells, columns.amount))
    if (signedAmount === null) {
      recordSkip(line, 'invalid_amount')
      continue
    }
    const amount = Math.abs(signedAmount)
    if (!isValidAmount(amount)) {
      recordSkip(line, 'amount_range')
      continue
    }

    const mappedCategory = rawCategory
      ? Object.hasOwn(categoryMap, rawCategory)
        ? categoryMap[rawCategory]
        : guessCsvCategory(rawCategory, categories)
      : null
    const category = mappedCategory && categories.includes(mappedCategory) ? mappedCategory : null

    const rawPayment = cell(cells, columns.payment)
    const payment_method = rawPayment
      ? Object.hasOwn(paymentMap, rawPayment)
        ? paymentMap[rawPayment]
        : guessCsvPayment(rawPayment)
      : null

    signed.push({
      line,
      occurred_on: parsedDate.iso,
      item: rawItem,
      key,
      amount,
      negative: signedAmount < 0,
      rawCategory,
      category,
      rawPayment,
      payment_method,
    })
  }

  let filtered = signed
  const hasNegative = signed.some((r) => r.negative)
  const hasPositive = signed.some((r) => !r.negative)
  const hasSignedMix = columns.type === null && hasNegative && hasPositive
  if (hasSignedMix) {
    filtered = []
    for (const row of signed) {
      if (!row.negative) {
        recordSkip(row.line, 'positive_in_signed')
      } else {
        filtered.push(row)
      }
    }
  }

  const seen = new Map<string, number>()
  const rows: ParsedCsvRow[] = filtered.map((row) => {
    const base = `${row.occurred_on}|${pythonFloatRepr(row.amount)}|${row.key}`
    const count = (seen.get(base) ?? 0) + 1
    seen.set(base, count)
    const dedupe_key = sha256Hex(`${base}|${count}`)
    const id = entryIdFromDedupeKey(dedupe_key)
    return {
      line: row.line,
      occurred_on: row.occurred_on,
      item: row.item,
      key: row.key,
      amount: row.amount,
      rawCategory: row.rawCategory,
      category: row.category,
      rawPayment: row.rawPayment,
      payment_method: row.payment_method,
      dedupe_key,
      id,
    }
  })

  const newRows = rows.filter(
    (row) => !existingIds.has(row.id) && !existingDedupeKeys.has(row.dedupe_key),
  )

  const activeCategories = [...new Set(rows.map((row) => row.rawCategory).filter(Boolean))]
  const activePayments = [...new Set(rows.map((row) => row.rawPayment).filter(Boolean))]

  return {
    rows,
    newRows,
    duplicateCount: rows.length - newRows.length,
    readCount: table.records.length,
    skipped,
    skipCounts,
    ambiguousDateCount,
    hasSignedMix,
    rawCategories: activeCategories,
    rawPayments: activePayments,
  }
}

export async function loadExistingDedupeSets(): Promise<{
  ids: Set<string>
  dedupeKeys: Set<string>
}> {
  const all = await db.entries.toArray()
  const ids = new Set<string>()
  const dedupeKeys = new Set<string>()
  for (const entry of all) {
    ids.add(entry.id)
    if (entry.dedupe_key) dedupeKeys.add(entry.dedupe_key)
  }
  return { ids, dedupeKeys }
}

function seedImportMappings(rows: ParsedCsvRow[]): Map<string, string> {
  const counts = new Map<string, Map<string, number>>()
  for (const row of rows) {
    if (!row.category) continue
    let perItem = counts.get(row.key)
    if (!perItem) {
      perItem = new Map()
      counts.set(row.key, perItem)
    }
    perItem.set(row.category, (perItem.get(row.category) ?? 0) + 1)
  }
  const seeded = new Map<string, string>()
  for (const [key, perItem] of counts) {
    let bestCat = ''
    let bestCount = -1
    for (const [category, count] of perItem) {
      if (count > bestCount) {
        bestCat = category
        bestCount = count
      }
    }
    if (bestCat) seeded.set(key, bestCat)
  }
  return seeded
}

export async function commitCsvImport(
  preview: CsvPreview,
): Promise<{ imported: number; duplicates: number; skipped: number; mappings: number }> {
  const categories = await getCategories()
  return db.transaction('rw', db.entries, db.item_mappings, async () => {
    const existing = await db.entries.toArray()
    const existingIds = new Set(existing.map((e) => e.id))
    const existingKeys = new Set(
      existing.map((e) => e.dedupe_key).filter((k): k is string => k !== null),
    )

    const freshRows = preview.rows.filter(
      (row) => !existingIds.has(row.id) && !existingKeys.has(row.dedupe_key),
    )
    const seeds = seedImportMappings(preview.rows)

    let mappingsWritten = 0
    const seenSeedKeys = new Set<string>()
    for (const row of freshRows) {
      const seedCat = seeds.get(row.key)
      if (!seedCat || seenSeedKeys.has(row.key) || !categories.includes(seedCat)) continue
      seenSeedKeys.add(row.key)
      const current = await db.item_mappings.get(row.key)
      if (!current || (current.source !== 'user' && current.category !== seedCat)) {
        await db.item_mappings.put({
          item: row.key,
          category: seedCat,
          source: 'import',
          updated_at: bumpIso(current?.updated_at),
          dirty: 1,
        })
        mappingsWritten++
      }
    }

    const now = nowIso()
    let imported = 0
    for (const row of freshRows) {
      let category = row.category
      let status: StoredEntry['status'] = 'ok'
      let source: StoredEntry['source'] = 'import'

      if (category === null) {
        const mapping = await db.item_mappings.get(row.key)
        if (mapping && categories.includes(mapping.category)) {
          category = mapping.category
          source = mapping.source
        } else {
          status = 'pending'
        }
      }

      const entry: StoredEntry = {
        id: row.id,
        item: row.item,
        amount: row.amount,
        category,
        confidence: null,
        status,
        source,
        payment_method: row.payment_method,
        occurred_on: row.occurred_on,
        created_at: now,
        updated_at: now,
        deleted: 0,
        dedupe_key: row.dedupe_key,
        dirty: 1,
      }
      await db.entries.put(entry)
      imported++
    }

    return {
      imported,
      duplicates: preview.rows.length - imported,
      skipped: preview.skipped.length,
      mappings: mappingsWritten,
    }
  })
}
