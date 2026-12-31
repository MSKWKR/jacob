import { locale, t } from '../lib/locale'
import { round2 } from '../lib/summarize'
import type { PaymentMethod } from '../lib/types'

const amounts = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 })
export const formatAmount = (value: number) => amounts.format(value)

/** A part of a whole as a whole percentage; anything above zero never reads as 0%. */
export function formatShare(share: number): string {
  const percent = Math.round(share * 100)
  return percent === 0 ? '<1%' : `${percent}%`
}

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cash: t('Cash', '現金'),
  card: t('Card', '刷卡'),
  cod: t('COD', '貨到付款'),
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
  return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(toDate(month))
}

export function formatMonthShort(month: string): string {
  return new Intl.DateTimeFormat(locale, { month: 'short' }).format(toDate(month))
}

/** Average daily spend for elapsed days in a month; whole NT$ from 10 up to keep stat strips quiet. */
export function dailyAverage(total: number, elapsedDays: number): number {
  if (total <= 0 || elapsedDays <= 0) return 0
  const average = total / elapsedDays
  return average >= 10 ? Math.round(average) : round2(average)
}

export interface MonthDelta {
  direction: 'up' | 'down' | 'flat'
  text: string
  ariaLabel: string
}

/** Percentage change against the matching period of the previous month. */
export function formatMonthDelta(current: number, previous: number, prevMonthName: string): MonthDelta | null {
  if (previous <= 0 || current <= 0) return null
  const percent = Math.round(((current - previous) / previous) * 100)
  if (percent > 0) {
    const value = formatAmount(percent)
    return {
      direction: 'up',
      text: `${value}%`,
      ariaLabel: t(`Up ${value}% compared with ${prevMonthName}`, `較${prevMonthName}增加 ${value}%`),
    }
  }
  if (percent < 0) {
    const value = formatAmount(Math.abs(percent))
    return {
      direction: 'down',
      text: `${value}%`,
      ariaLabel: t(`Down ${value}% compared with ${prevMonthName}`, `較${prevMonthName}減少 ${value}%`),
    }
  }
  return {
    direction: 'flat',
    text: '0%',
    ariaLabel: t(`Same as ${prevMonthName}`, `與${prevMonthName}持平`),
  }
}

export function formatDay(date: string, today: string): string {
  if (date === today) return t('Today', '今天')
  const day = toDate(date)
  const yesterday = toDate(today)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day.getTime() === yesterday.getTime()) return t('Yesterday', '昨天')
  return new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.slice(0, 4) === today.slice(0, 4) ? undefined : 'numeric',
  }).format(day)
}

export function formatDateTime(timestamp: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(timestamp),
  )
}
