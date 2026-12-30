import { describe, expect, it } from 'vitest'
import categories from '../../../config/categories.json'
import normalizeCases from '../../../shared/normalize_cases.json'
import summaryCases from '../../../shared/summary_cases.json'
import { normalize } from './normalize'
import { round2, summarize } from './summarize'
import type { Entry } from './types'

describe('shared normalize cases', () => {
  it.each(normalizeCases)('$input', ({ input, expected }) => {
    expect(normalize(input)).toBe(expected)
  })
})

describe('shared summary cases', () => {
  it.each(summaryCases)('$name', ({ entries, month, expected }) => {
    expect(summarize(entries as Entry[], month, categories.map((c) => c.name))).toEqual(expected)
  })
})

describe('normalize', () => {
  it.each(['J\u030c', '\u0130', '\u212b \ufb01', 'ＡＢ\u3000ｶﾞ'])(
    'is idempotent for %j',
    (text) => {
      expect(normalize(normalize(text))).toBe(normalize(text))
    },
  )

  it('composes a pair left by lowercasing', () => {
    expect(normalize('J\u030c')).toBe('\u01f0')
  })
})

describe('server parity', () => {
  it('rounds half up, like Math.round(x * 100) / 100', () => {
    // 2.675 is stored as 2.67499999..., but times 100 it is 267.5.
    expect([0.125, 0.375, 2.675, 0.1 + 0.2].map(round2)).toEqual([0.13, 0.38, 2.68, 0.3])
  })

  it('orders ties by code point, not by UTF-16 unit or locale', () => {
    const rows = ['\u{20000}', '\uff21', 'b', 'B'].map(
      (category) => ({ category, amount: 1, occurred_on: '2026-01-01', deleted: 0 }) as Entry,
    )
    const order = summarize(rows, '2026-01', rows.map((r) => r.category!)).by_category.map((c) => c.category)
    expect(order).toEqual(['B', 'b', '\uff21', '\u{20000}'])
  })
})
