export function nowIso(): string {
  return new Date().toISOString()
}

/** New `updated_at` for a modified row: never earlier than or equal to the old one, despite clock skew. */
export function bumpIso(old?: string): string {
  const now = nowIso()
  if (!old || now > old) return now
  const next = new Date(Date.parse(old) + 1).toISOString()
  // Past year 9999 the format grows a sign and the server would reject the row.
  return next.length === old.length ? next : old
}

/** The phone's local calendar date. `toISOString()` would give the UTC date. */
export function localToday(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function monthOf(date: string): string {
  return date.slice(0, 7)
}

export function dayOfMonth(date: string): number {
  return Number(date.slice(8, 10))
}

export function daysInMonth(month: string): number {
  const [year, m] = month.split('-').map(Number)
  return new Date(year, m, 0).getDate()
}

export function previousMonth(month: string): string {
  const [year, m] = month.split('-').map(Number)
  return m === 1 ? `${year - 1}-12` : `${year}-${String(m - 1).padStart(2, '0')}`
}

/** Matching calendar cutoff in the previous month, clamped to its last day. */
export function previousMonthCutoff(today: string): string {
  const prev = previousMonth(monthOf(today))
  const day = Math.min(dayOfMonth(today), daysInMonth(prev))
  return `${prev}-${String(day).padStart(2, '0')}`
}
