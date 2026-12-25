import type { PaymentMethod } from '../lib/types'

const amounts = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
export const formatAmount = (value: number) => amounts.format(value)

/** A part of a whole as a whole percentage; anything above zero never reads as 0%. */
export function formatShare(share: number): string {
  const percent = Math.round(share * 100)
  return percent === 0 ? '<1%' : `${percent}%`
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: 'Cash',
  card: 'Card',
  cod: 'COD',
}

/** Local midnight; `new Date('YYYY-MM-DD')` would be UTC. */
function toDate(date: string): Date {
  const [year, month, day = 1] = date.split('-').map(Number)
  const result = new Date(2000, 0, 1)
  result.setFullYear(year, month - 1, day)
  return result
}

export function shiftMonth(month: string, by: number): string {
  const date = toDate(month)
  date.setMonth(date.getMonth() + by)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

export function formatMonth(month: string): string {
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(toDate(month))
}

export function formatDay(date: string, today: string): string {
  if (date === today) return 'Today'
  const day = toDate(date)
  const yesterday = toDate(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day.getTime() === yesterday.getTime()) return 'Yesterday'
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  }).format(day)
}

export function formatDateTime(timestamp: string): string {
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(timestamp),
  )
}
