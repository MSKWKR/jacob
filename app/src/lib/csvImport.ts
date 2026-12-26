import { bumpIso, nowIso } from './dates'
import { db } from './db'
import { t } from './locale'
import { normalize } from './normalize'
import { getCategories } from './settings'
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

// --- Pure-JS SHA-256 and UUIDv5 (works offline and on non-HTTPS origins) --------------------

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const encoder = new TextEncoder()

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

function sha256Hex(text: string): string {
  const bytes = encoder.encode(text)
  const bitLen = bytes.length * 8
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x6a09e667
  let h1 = 0xbb67ae85
  let h2 = 0x3c6ef372
  let h3 = 0xa54ff53a
  let h4 = 0x510e527f
  let h5 = 0x9b05688c
  let h6 = 0x1f83d9ab
  let h7 = 0x5be0cd19
  const w = new Uint32Array(64)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    let f = h5
    let g = h6
    let h = h7
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const temp2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
    h5 = (h5 + f) >>> 0
    h6 = (h6 + g) >>> 0
    h7 = (h7 + h) >>> 0
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7].map((n) => n.toString(16).padStart(8, '0')).join('')
}

function sha1Bytes(input: Uint8Array): Uint8Array {
  const bitLen = input.length * 8
  const paddedLen = Math.ceil((input.length + 9) / 64) * 64
  const padded = new Uint8Array(paddedLen)
  padded.set(input)
  padded[input.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false)
  view.setUint32(paddedLen - 4, bitLen >>> 0, false)

  let h0 = 0x67452301
  let h1 = 0xefcdab89
  let h2 = 0x98badcfe
  let h3 = 0x10325476
  let h4 = 0xc3d2e1f0
  const w = new Uint32Array(80)

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false)
    for (let i = 16; i < 80; i++) {
      const val = w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]
      w[i] = ((val << 1) | (val >>> 31)) >>> 0
    }
    let a = h0
    let b = h1
    let c = h2
    let d = h3
    let e = h4
    for (let i = 0; i < 80; i++) {
      let f: number
      let k: number
      if (i < 20) {
        f = (b & c) | (~b & d)
        k = 0x5a827999
      } else if (i < 40) {
        f = b ^ c ^ d
        k = 0x6ed9eba1
      } else if (i < 60) {
        f = (b & c) | (b & d) | (c & d)
        k = 0x8f1bbcdc
      } else {
        f = b ^ c ^ d
        k = 0xca62c1d6
      }
      const temp = ((((a << 5) | (a >>> 27)) >>> 0) + f + e + k + w[i]) >>> 0
      e = d
      d = c
      c = ((b << 30) | (b >>> 2)) >>> 0
      b = a
      a = temp
    }
    h0 = (h0 + a) >>> 0
    h1 = (h1 + b) >>> 0
    h2 = (h2 + c) >>> 0
    h3 = (h3 + d) >>> 0
    h4 = (h4 + e) >>> 0
  }

  const out = new Uint8Array(20)
  const outView = new DataView(out.buffer)
  outView.setUint32(0, h0, false)
  outView.setUint32(4, h1, false)
  outView.setUint32(8, h2, false)
  outView.setUint32(12, h3, false)
  outView.setUint32(16, h4, false)
  return out
}

// uuid.NAMESPACE_OID (6ba7b812-9dad-11d1-80b4-00c04fd430c8), matching server/jacob/importer.py.
const NAMESPACE_OID = Uint8Array.from([
  0x6b, 0xa7, 0xb8, 0x12, 0x9d, 0xad, 0x11, 0xd1, 0x80, 0xb4, 0x00, 0xc0, 0x4f, 0xd4, 0x30, 0xc8,
])

export function entryIdFromDedupeKey(dedupeKey: string): string {
  const nameBytes = encoder.encode(dedupeKey)
  const combined = new Uint8Array(NAMESPACE_OID.length + nameBytes.length)
  combined.set(NAMESPACE_OID)
  combined.set(nameBytes, NAMESPACE_OID.length)
  const digest = sha1Bytes(combined).slice(0, 16)
  digest[6] = (digest[6] & 0x0f) | 0x50
  digest[8] = (digest[8] & 0x3f) | 0x80
  const hex = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Formats numbers like Python's `float.__repr__` for integers and standard decimals so CLI and app dedupe keys match. */
function pythonFloatRepr(amount: number): string {
  return Number.isInteger(amount) ? `${amount}.0` : String(amount)
}

// --- Decoding and CSV table parsing ---------------------------------------------------------

export function decodeCsvBytes(buffer: ArrayBuffer): string {
  if (buffer.byteLength > MAX_CSV_BYTES) {
    throw new Error(
      t('This CSV file is too large (over 20 MB).', '這個 CSV 檔案太大（超過 20 MB）。'),
    )
  }
  const bytes = new Uint8Array(buffer)
  if (bytes.length === 0) {
    throw new Error(t('This file is empty.', '這個檔案是空的。'))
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
    throw new Error(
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
    throw new Error(t('Unclosed quote in CSV file.', 'CSV 檔案中有未閉合的引號。'))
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
        throw new Error(t('This file is empty.', '這個檔案是空的。'))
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
    throw new Error(
      t(
        'No columns found. Expected a comma, semicolon, or tab-separated CSV.',
        '找不到欄位。請確認檔案是以逗號、分號或 Tab 分隔的 CSV。',
      ),
    )
  }

  const headers = best.records[0].cells.map((header, index) => header.trim() || `Column ${index + 1}`)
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
