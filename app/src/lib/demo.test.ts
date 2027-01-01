import { describe, expect, it, vi } from 'vitest'
import { demoResponse } from './demo'
import { localToday } from './dates'
import type { SyncResponse } from './types'

describe('demo seed', () => {
  it('refreshes an existing demo ledger with current-month sample expenses', () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T04:00:00.000Z') })
    try {
      const response = demoResponse('/api/v1/sync', { since: 2 }) as SyncResponse
      expect(response.cursor).toBeGreaterThan(3)
      expect(response.changes.entries.length).toBeGreaterThan(0)
      expect(response.changes.entries[0].occurred_on).toBe(localToday())
      expect(response.changes.entries.some((entry) => entry.occurred_on.startsWith('2027-01'))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not reseed after the current demo seed cursor', () => {
    const initial = demoResponse('/api/v1/sync', { since: null }) as SyncResponse
    const response = demoResponse('/api/v1/sync', { since: initial.cursor }) as SyncResponse
    expect(response.changes.entries).toEqual([])
  })

  it('refreshes the samples when the month changes', () => {
    vi.useFakeTimers({ now: new Date('2027-01-31T04:00:00.000Z') })
    try {
      const january = demoResponse('/api/v1/sync', { since: null }) as SyncResponse
      vi.setSystemTime(new Date('2027-02-01T04:00:00.000Z'))
      const february = demoResponse('/api/v1/sync', { since: january.cursor }) as SyncResponse
      expect(february.cursor).toBeGreaterThan(january.cursor)
      expect(february.changes.entries.some((entry) => entry.occurred_on === '2027-01-01')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([
    ['2027-01-01T04:00:00.000Z', '2026-12', 31],
    ['2028-03-01T04:00:00.000Z', '2028-02', 29],
  ])('provides an expense for every day of the previous month on %s', (now, month, days) => {
    vi.useFakeTimers({ now: new Date(now) })
    try {
      const response = demoResponse('/api/v1/sync', { since: 3 }) as SyncResponse
      const dates = new Set(response.changes.entries.map((entry) => entry.occurred_on))
      for (let day = 1; day <= days; day++) {
        expect(dates.has(`${month}-${String(day).padStart(2, '0')}`)).toBe(true)
      }
      expect(new Set(response.changes.entries.map((entry) => entry.id)).size).toBe(response.changes.entries.length)
    } finally {
      vi.useRealTimers()
    }
  })
})
