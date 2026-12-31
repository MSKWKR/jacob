import { expect, it } from 'vitest'
import { dailyAverage, formatMonthDelta, formatShare } from './format'

it('never shows a share above zero as 0%', () => {
  expect([1, 0.505, 0.005, 0.0049, 0.00001].map(formatShare)).toEqual([
    '100%',
    '51%',
    '1%',
    '<1%',
    '<1%',
  ])
})

it('computes quiet daily averages for elapsed days', () => {
  expect(dailyAverage(0, 15)).toBe(0)
  expect(dailyAverage(17789, 31)).toBe(574)
  expect(dailyAverage(240, 1)).toBe(240)
  expect(dailyAverage(5, 3)).toBe(1.67)
  expect(dailyAverage(0.3, 1)).toBe(0.3)
})

it('formats previous-month percentage changes and omits missing baselines', () => {
  expect(formatMonthDelta(100, 0, 'Nov')).toBeNull()
  expect(formatMonthDelta(0, 100, 'Nov')).toBeNull()
  expect(formatMonthDelta(120, 100, 'Nov')).toMatchObject({ direction: 'up', text: '20%' })
  expect(formatMonthDelta(88, 100, 'Nov')).toMatchObject({ direction: 'down', text: '12%' })
  expect(formatMonthDelta(100.2, 100, 'Nov')).toMatchObject({ direction: 'flat', text: '0%' })
})
