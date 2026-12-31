import { expect, it } from 'vitest'
import {
  dailyAverage,
  formatMonthDelta,
  formatShare,
  shiftMonth,
  yearMonth,
  yearPage,
  yearPageEnd,
} from './format'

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

it('formats and shifts year-month strings across year boundaries', () => {
  expect(yearMonth(2026, 3)).toBe('2026-03')
  expect(yearMonth(99, 12)).toBe('0099-12')
  expect(shiftMonth('2026-01', -1)).toBe('2025-12')
  expect(shiftMonth('2025-12', 1)).toBe('2026-01')
})

it('anchors 12-year picker pages to the latest year and clamps at 1943', () => {
  expect(yearPageEnd(2026, 2026)).toBe(2026)
  expect(yearPageEnd(2015, 2026)).toBe(2026)
  expect(yearPageEnd(2014, 2026)).toBe(2014)
  expect(yearPageEnd(2003, 2026)).toBe(2014)
  expect(yearPageEnd(1943, 2026)).toBe(1954)
  expect(yearPageEnd(1900, 2026)).toBe(1954)
  expect(yearPage(2026)).toEqual([2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026])
  expect(yearPage(1954)).toEqual([1943, 1944, 1945, 1946, 1947, 1948, 1949, 1950, 1951, 1952, 1953, 1954])
  expect(yearPage(1946)).toEqual([1943, 1944, 1945, 1946])
})
