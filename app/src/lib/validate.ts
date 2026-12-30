import { UserError } from './userError'
import { normalize } from './normalize'
import type { Entry, ItemMapping } from './types'

// The server rejects a whole push over one bad row, so these limits must match its own.
export const MAX_ITEM = 500
export const MAX_CATEGORY = 100
const MAX_DEDUPE_KEY = 200
// NFKC can expand one character into up to 18.
const MAX_NORMALIZED_ITEM = MAX_ITEM * 18

export type ValidationField = 'item' | 'amount' | 'occurred_on' | 'category' | 'payment_method'

/** Thrown by the mutators in entries.ts. The message can be shown to the user. */
export class ValidationError extends UserError {
  readonly field: ValidationField

  constructor(field: ValidationField, message: string) {
    super(message)
    this.name = 'ValidationError'
    this.field = field
  }
}

/** 1 to `max` code points and no lone surrogates. */
function isText(value: unknown, max: number): value is string {
  if (typeof value !== 'string' || value.length === 0 || /\p{Surrogate}/u.test(value)) return false
  return value.length <= max || Array.from(value).length <= max
}

export function isValidItem(value: unknown): value is string {
  return isText(value, MAX_ITEM) && normalize(value) !== ''
}

export function isValidCategory(value: unknown): value is string {
  return isText(value, MAX_CATEGORY)
}

export function isValidAmount(value: unknown): value is number {
  return typeof value === 'number' && value > 0 && value < 1e9
}

export function isValidDate(value: unknown): value is string {
  // Year 0000 exists in JavaScript but not in Python.
  if (typeof value !== 'string' || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

export function isExpenseDate(value: unknown): value is string {
  const latest = new Date(Date.now() + 5 * 366 * 86_400_000).toISOString().slice(0, 10)
  return isValidDate(value) && value <= latest
}

export function isTimestamp(value: unknown): value is string {
  if (
    typeof value !== 'string' ||
    !/^(?!0000)\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return false
  }
  const date = new Date(value)
  return !Number.isNaN(date.getTime()) && date.toISOString() === value
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const SOURCES: readonly unknown[] = ['user', 'jev', 'import']
const STATUSES: readonly unknown[] = ['ok', 'pending', 'needs_review']
export const PAYMENTS: readonly unknown[] = ['cash', 'card', 'cod', null]

export function isEntry(row: unknown): row is Entry {
  return (
    isRecord(row) &&
    typeof row.id === 'string' &&
    UUID.test(row.id) &&
    isValidItem(row.item) &&
    isValidAmount(row.amount) &&
    (row.category === null || isValidCategory(row.category)) &&
    (row.confidence === null ||
      (typeof row.confidence === 'number' && row.confidence >= 0 && row.confidence <= 1)) &&
    STATUSES.includes(row.status) &&
    SOURCES.includes(row.source) &&
    PAYMENTS.includes(row.payment_method) &&
    isValidDate(row.occurred_on) &&
    isTimestamp(row.created_at) &&
    isTimestamp(row.updated_at) &&
    (row.deleted === 0 || row.deleted === 1) &&
    (row.dedupe_key === null || isText(row.dedupe_key, MAX_DEDUPE_KEY))
  )
}

export function isMapping(row: unknown): row is ItemMapping {
  return (
    isRecord(row) &&
    isText(row.item, MAX_NORMALIZED_ITEM) &&
    normalize(row.item) === row.item &&
    isValidCategory(row.category) &&
    SOURCES.includes(row.source) &&
    isTimestamp(row.updated_at)
  )
}
