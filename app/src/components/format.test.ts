import { expect, it } from 'vitest'
import { formatShare } from './format'

it('never shows a share above zero as 0%', () => {
  expect([1, 0.505, 0.005, 0.0049, 0.00001].map(formatShare)).toEqual([
    '100%',
    '51%',
    '1%',
    '<1%',
    '<1%',
  ])
})
