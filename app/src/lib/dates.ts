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
