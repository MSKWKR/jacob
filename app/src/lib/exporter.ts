import { localToday, nowIso } from './dates'
import { db } from './db'
import { t } from './locale'
import { entryBeats, mappingBeats, pickEntry, pickMapping } from './merge'
import { UserError } from './userError'
import type { Entry, ItemMapping } from './types'
import { isEntry, isExpenseDate, isMapping, isRecord } from './validate'

/** Everything, tombstones included, so it can restore a wiped phone. */
export async function exportJson(): Promise<File> {
  const data = await db.transaction('r', db.entries, db.item_mappings, async () => ({
    entries: (await db.entries.toArray()).map(pickEntry),
    item_mappings: (await db.item_mappings.toArray()).map(pickMapping),
  }))
  const text = JSON.stringify({ app: 'jacob', version: 1, exported_at: nowIso(), ...data })
  return new File([text], `jacob-${localToday()}.json`, { type: 'application/json' })
}

const MAX_JSON_BYTES = 20 * 1024 * 1024

const CSV_COLUMNS = [
  'occurred_on',
  'item',
  'amount',
  'category',
  'payment_method',
  'status',
  'source',
  'id',
] as const

function csvCell(value: string | number | null): string {
  if (value === null) return ''
  let text = String(value)
  // Spreadsheets run text starting with these as a formula, even after leading spaces.
  if (typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export async function exportCsv(): Promise<File> {
  const rows = (await db.entries.orderBy('occurred_on').toArray())
    .filter((e) => !e.deleted)
    .sort(
      (a, b) =>
        a.occurred_on.localeCompare(b.occurred_on) || a.created_at.localeCompare(b.created_at),
    )
  const lines = [
    CSV_COLUMNS.join(','),
    ...rows.map((row) => CSV_COLUMNS.map((column) => csvCell(row[column])).join(',')),
  ]
  // The BOM makes Excel read the file as UTF-8.
  const text = `\uFEFF${lines.join('\r\n')}\r\n`
  return new File([text], `jacob-${localToday()}.csv`, { type: 'text/csv' })
}

/** Opens the share sheet where files can be shared, otherwise downloads. */
export async function shareOrDownload(file: File): Promise<void> {
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return
    } catch (error) {
      // AbortError means the user closed the sheet; anything else falls back to a download.
      if (error instanceof Error && error.name === 'AbortError') return
    }
  }
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  // Revoking at once can cancel the download.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function parseExport(text: string): { entries: Entry[]; item_mappings: ItemMapping[] } {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new UserError(t('This file is not JSON.', '這個檔案不是 JSON 格式。'))
  }
  if (!isRecord(data) || data.app !== 'jacob' || data.version !== 1) {
    throw new UserError(t('This is not a JACOB export.', '這不是 JACOB 匯出的檔案。'))
  }
  const { entries, item_mappings } = data
  if (!Array.isArray(entries) || !Array.isArray(item_mappings)) {
    throw new UserError(t('The export is missing its rows.', '匯出檔案缺少資料列。'))
  }
  const latest = new Date(Date.now() + 5 * 60_000).toISOString()
  const badEntry = entries.findIndex((row) =>
    !isEntry(row) || row.updated_at > latest || row.created_at > latest || !isExpenseDate(row.occurred_on),
  )
  if (badEntry >= 0) throw new UserError(t(`Entry ${badEntry + 1} in the file is invalid.`, `檔案中第 ${badEntry + 1} 筆支出無效。`))
  const badMapping = item_mappings.findIndex((row) => !isMapping(row) || row.updated_at > latest)
  if (badMapping >= 0) throw new UserError(t(`Item mapping ${badMapping + 1} in the file is invalid.`, `檔案中第 ${badMapping + 1} 條分類記錄無效。`))
  return { entries: entries as Entry[], item_mappings: item_mappings as ItemMapping[] }
}

/**
 * Merges an export into the local data. All rows are validated first; nothing is written if any is
 * invalid. Returns how many rows were accepted; they are marked dirty for the next sync.
 */
export async function importJson(file: Blob): Promise<{ entries: number; mappings: number }> {
  if (file.size > MAX_JSON_BYTES) {
    throw new UserError(t('This JSON file is too large (over 20 MB).', '這個 JSON 檔案太大（超過 20 MB）。'))
  }
  const data = parseExport(await file.text())
  return db.transaction('rw', db.entries, db.item_mappings, async () => {
    let entries = 0
    let mappings = 0
    for (const row of data.entries) {
      const local = await db.entries.get(row.id)
      if (local && !entryBeats(row, local)) continue
      await db.entries.put({ ...pickEntry(row), dirty: 1 })
      entries += 1
    }
    for (const row of data.item_mappings) {
      const local = await db.item_mappings.get(row.item)
      if (local && !mappingBeats(row, local)) continue
      await db.item_mappings.put({ ...pickMapping(row), dirty: 1 })
      mappings += 1
    }
    return { entries, mappings }
  })
}
