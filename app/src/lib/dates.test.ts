import { afterEach, describe, expect, it, vi } from 'vitest'
import { bumpIso, dayOfMonth, daysInMonth, localToday, monthOf, nowIso, previousMonth, previousMonthCutoff } from './dates'

afterEach(() => vi.useRealTimers())

describe('local date in Asia/Taipei', () => {
  it('runs with the Taipei offset', () => {
    expect(new Date('2026-01-01T00:00:00Z').getTimezoneOffset()).toBe(-480)
  })

  it.each([
    ['2026-01-31T15:59:59.999Z', '2026-01-31'], // 23:59:59 local
    ['2026-01-31T16:00:00.000Z', '2026-02-01'], // 00:00 local, UTC still January
    ['2026-01-31T22:59:00.000Z', '2026-02-01'], // 06:59 local
    ['2026-01-31T23:00:00.000Z', '2026-02-01'], // 07:00 local
    ['2026-02-01T00:00:00.000Z', '2026-02-01'], // 08:00 local, both calendars agree again
  ])('%s is %s', (utc, local) => {
    vi.useFakeTimers({ now: new Date(utc) })
    expect(localToday()).toBe(local)
    expect(nowIso()).toBe(utc)
  })

  it('takes the month from the date', () => {
    expect(monthOf('2026-02-01')).toBe('2026-02')
    expect(dayOfMonth('2026-02-09')).toBe(9)
    expect(daysInMonth('2026-02')).toBe(28)
    expect(daysInMonth('2024-02')).toBe(29)
    expect(previousMonth('2026-01')).toBe('2025-12')
    expect(previousMonth('2026-03')).toBe('2026-02')
    expect(previousMonthCutoff('2026-01-15')).toBe('2025-12-15')
    expect(previousMonthCutoff('2026-03-31')).toBe('2026-02-28')
    expect(previousMonthCutoff('2024-03-31')).toBe('2024-02-29')
  })
})

describe('bumpIso', () => {
  it('uses now, but always moves past the old value', () => {
    vi.useFakeTimers({ now: new Date('2026-03-01T00:00:00.000Z') })
    expect(bumpIso('2026-02-01T00:00:00.000Z')).toBe('2026-03-01T00:00:00.000Z')
    expect(bumpIso('2026-03-01T00:00:00.000Z')).toBe('2026-03-01T00:00:00.001Z')
    expect(bumpIso('2030-01-01T00:00:00.999Z')).toBe('2030-01-01T00:00:01.000Z')
    expect(bumpIso()).toBe('2026-03-01T00:00:00.000Z')
  })
})
