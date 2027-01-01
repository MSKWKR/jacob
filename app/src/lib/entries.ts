import { bumpIso, localToday, nowIso } from './dates'
import { db } from './db'
import { t } from './locale'
import { normalize } from './normalize'
import { getCategories, saveSettings } from './settings'
import { UserError } from './userError'
import type { Entry, PaymentMethod, StoredEntry } from './types'
import {
  isValidAmount,
  isValidCategory,
  isExpenseDate,
  isValidItem,
  MAX_CATEGORY,
  MAX_ITEM,
  PAYMENTS,
  ValidationError,
} from './validate'

export interface NewEntry {
  item: string
  amount: number
  payment_method: PaymentMethod | null
  /** Defaults to today in local time. */
  occurred_on?: string
}

export interface EntryPatch {
  item?: string
  amount?: number
  payment_method?: PaymentMethod | null
  occurred_on?: string
  /** Pass only when the user picked it: it confirms the entry and teaches the item mapping. */
  category?: string
}

type Classification = Pick<Entry, 'category' | 'confidence' | 'status' | 'source'>

const byUser = (category: string): Classification => ({
  category,
  confidence: null,
  status: 'ok',
  source: 'user',
})

type Fields = Pick<Entry, 'item' | 'amount' | 'payment_method' | 'occurred_on'>

function check(entry: Fields, category?: string): void {
  if (!isValidItem(entry.item)) {
    throw new ValidationError('item', t(`Enter an item of at most ${MAX_ITEM} characters.`, `請輸入有效的品項名稱（最多 ${MAX_ITEM} 個字元）。`))
  }
  if (!isValidAmount(entry.amount)) {
    throw new ValidationError('amount', t('Enter an amount above 0 and below 1,000,000,000.', '請輸入大於 0 且小於 10 億的金額。'))
  }
  if (!isExpenseDate(entry.occurred_on)) {
    throw new ValidationError('occurred_on', t('Enter a valid date.', '請輸入有效日期。'))
  }
  if (!PAYMENTS.includes(entry.payment_method)) {
    throw new ValidationError('payment_method', t('Choose Cash, Card or COD.', '請選擇現金、刷卡或貨到付款。'))
  }
  if (category !== undefined && !isValidCategory(category)) {
    throw new ValidationError(
      'category',
      t(`Choose a category of at most ${MAX_CATEGORY} characters.`, `請選擇有效的類別（最多 ${MAX_CATEGORY} 個字元）。`),
    )
  }
}

/** Category from the local mapping, else pending. A category no longer offered is ignored, as on the server. */
async function lookup(item: string): Promise<Classification> {
  const mapping = await db.item_mappings.get(normalize(item))
  if (mapping && (await getCategories()).includes(mapping.category)) {
    return { category: mapping.category, confidence: null, status: 'ok', source: mapping.source }
  }
  return { category: null, confidence: null, status: 'pending', source: 'user' }
}

async function live(id: string): Promise<StoredEntry> {
  const entry = await db.entries.get(id)
  if (!entry || entry.deleted) throw new UserError(t('This entry no longer exists.', '這筆支出已不存在。'))
  return entry
}

async function put(old: StoredEntry, changes: Partial<Entry>): Promise<StoredEntry> {
  const next: StoredEntry = { ...old, ...changes, updated_at: bumpIso(old.updated_at), dirty: 1 }
  await db.entries.put(next)
  return next
}

/** Records the user's choice and applies it to other unresolved entries with the same item. */
async function learn(item: string, category: string, exceptId: string): Promise<void> {
  const key = normalize(item)
  const existing = await db.item_mappings.get(key)
  await db.item_mappings.put({
    item: key,
    category,
    source: 'user',
    updated_at: bumpIso(existing?.updated_at),
    dirty: 1,
  })
  const others = await db.entries
    .where('status')
    .anyOf('pending', 'needs_review')
    .filter((e) => !e.deleted && e.id !== exceptId && normalize(e.item) === key)
    .toArray()
  for (const other of others) await put(other, byUser(category))
}

const tables = () => [db.entries, db.item_mappings, db.meta]

export async function addEntry(input: NewEntry): Promise<StoredEntry> {
  const fields = {
    item: input.item.trim(),
    amount: input.amount,
    payment_method: input.payment_method,
    occurred_on: input.occurred_on ?? localToday(),
  }
  check(fields)
  return db.transaction('rw', tables(), async () => {
    const now = nowIso()
    const entry: StoredEntry = {
      id: crypto.randomUUID(),
      ...fields,
      ...(await lookup(fields.item)),
      created_at: now,
      updated_at: now,
      deleted: 0,
      dedupe_key: null,
      dirty: 1,
    }
    await db.entries.add(entry)
    // Commit the preference with the entry so a failed save is safe to retry.
    await saveSettings({ lastPaymentMethod: entry.payment_method })
    return entry
  })
}

export async function updateEntry(id: string, patch: EntryPatch): Promise<StoredEntry> {
  return db.transaction('rw', tables(), async () => {
    const old = await live(id)
    const fields = {
      item: patch.item?.trim() ?? old.item,
      amount: patch.amount ?? old.amount,
      payment_method:
        patch.payment_method === undefined ? old.payment_method : patch.payment_method,
      occurred_on: patch.occurred_on ?? old.occurred_on,
    }
    check(fields, patch.category)
    let classification: Partial<Classification> = {}
    if (patch.category !== undefined) classification = byUser(patch.category)
    else if (normalize(fields.item) !== normalize(old.item)) {
      classification = await lookup(fields.item)
    }
    const next = await put(old, { ...fields, ...classification })
    if (patch.category !== undefined) await learn(next.item, patch.category, id)
    return next
  })
}

/** Keeps a tombstone so the delete reaches the server. */
export async function deleteEntry(id: string): Promise<void> {
  await db.transaction('rw', db.entries, async () => {
    await put(await live(id), { deleted: 1 })
  })
}

/** Confirms or changes a category. */
export async function setCategory(id: string, category: string): Promise<void> {
  await updateEntry(id, { category })
}
