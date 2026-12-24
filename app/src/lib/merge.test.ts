import { describe, expect, it } from 'vitest'
import { entryBeats, mappingBeats } from './merge'
import type { Entry, ItemMapping, Source } from './types'

const older = '2026-01-01T00:00:00.000Z'
const newer = '2026-01-01T00:00:00.001Z'
const entry = (updated_at: string) => ({ updated_at }) as Entry
const mapping = (source: Source, updated_at: string) => ({ source, updated_at }) as ItemMapping

describe('merge rules', () => {
  it('entry: only strictly newer wins', () => {
    expect(entryBeats(entry(newer), entry(older))).toBe(true)
    expect(entryBeats(entry(older), entry(older))).toBe(false)
    expect(entryBeats(entry(older), entry(newer))).toBe(false)
  })

  it('mapping: user beats non-user regardless of time', () => {
    expect(mappingBeats(mapping('user', older), mapping('jev', newer))).toBe(true)
    expect(mappingBeats(mapping('import', newer), mapping('user', older))).toBe(false)
    expect(mappingBeats(mapping('user', newer), mapping('user', older))).toBe(true)
    expect(mappingBeats(mapping('jev', newer), mapping('import', older))).toBe(true)
    expect(mappingBeats(mapping('jev', older), mapping('jev', older))).toBe(false)
  })
})
