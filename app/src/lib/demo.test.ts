import { describe, expect, it, vi } from 'vitest'
import { demoResponse } from './demo'
import { localToday } from './dates'
import type { SyncResponse } from './types'

describe('demo seed', () => {
  it('refreshes an existing demo ledger with current-month sample expenses', () => {
    vi.useFakeTimers({ now: new Date('2027-01-01T04:00:00.000Z') })
    try {
      const response = demoResponse('/api/v1/sync', { since: 2 }) as SyncResponse
      expect(response.cursor).toBe(3)
      expect(response.changes.entries.length).toBeGreaterThan(0)
      expect(response.changes.entries[0].occurred_on).toBe(localToday())
      expect(response.changes.entries.some((entry) => entry.occurred_on.startsWith('2027-01'))).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not reseed after the current demo seed cursor', () => {
    const response = demoResponse('/api/v1/sync', { since: 3 }) as SyncResponse
    expect(response.changes.entries).toEqual([])
  })
})
