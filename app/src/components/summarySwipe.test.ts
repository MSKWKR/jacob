import { expect, it } from 'vitest'
import {
  applyDragBounds,
  decideSwipe,
  resolveDragAxis,
  rubberBand,
  settleDuration,
} from './summarySwipe'

it('waits past the deadzone and allows natural diagonal thumb swipes without blocking vertical scrolls', () => {
  expect(resolveDragAxis(3, 2)).toBeNull()
  expect(resolveDragAxis(12, 2)).toBe('x')
  expect(resolveDragAxis(-12, 4)).toBe('x')
  // Natural diagonal thumb arcs (~45°) lock horizontally instead of failing mid-swipe.
  expect(resolveDragAxis(10, 10)).toBe('x')
  expect(resolveDragAxis(-10, 9)).toBe('x')
  // Steeper vertical drags still scroll the page.
  expect(resolveDragAxis(6, 10)).toBe('y')
  expect(resolveDragAxis(4, 14)).toBe('y')
})

it('rubber-bands smoothly and asymptotically at month limits', () => {
  expect(rubberBand(0, 360)).toBe(0)
  const small = rubberBand(30, 360)
  const medium = rubberBand(120, 360)
  const huge = rubberBand(2000, 360)
  expect(small).toBeGreaterThan(0)
  expect(small).toBeLessThan(30)
  expect(medium).toBeGreaterThan(small)
  expect(huge).toBeGreaterThan(medium)
  expect(huge).toBeLessThan(360 * 0.28)
  expect(rubberBand(-120, 360)).toBeCloseTo(-medium, 6)
})

it('clamps valid drags to viewport width and rubber-bands blocked directions', () => {
  expect(applyDragBounds(120, 360, true, true)).toBe(120)
  expect(applyDragBounds(500, 360, true, true)).toBe(360)
  expect(applyDragBounds(-500, 360, true, true)).toBe(-360)

  const blockedPrev = applyDragBounds(120, 360, false, true)
  expect(blockedPrev).toBeGreaterThan(0)
  expect(blockedPrev).toBeLessThan(40)

  const blockedNext = applyDragBounds(-120, 360, true, false)
  expect(blockedNext).toBeLessThan(0)
  expect(blockedNext).toBeGreaterThan(-40)
})

it('commits on distance or fast flick, respects bounds, and cancels on opposite flick', () => {
  const width = 400
  // Slow drag past 25% threshold commits.
  expect(decideSwipe({ offset: 110, velocity: 0, width, canGoPrev: true, canGoNext: true })).toBe(-1)
  expect(decideSwipe({ offset: -110, velocity: 0, width, canGoPrev: true, canGoNext: true })).toBe(1)

  // Short slow drag snaps back.
  expect(decideSwipe({ offset: 60, velocity: 0.1, width, canGoPrev: true, canGoNext: true })).toBe(0)
  expect(decideSwipe({ offset: -60, velocity: -0.1, width, canGoPrev: true, canGoNext: true })).toBe(0)

  // Fast flick over a short distance commits, unless too tiny.
  expect(decideSwipe({ offset: 24, velocity: 0.6, width, canGoPrev: true, canGoNext: true })).toBe(-1)
  expect(decideSwipe({ offset: -24, velocity: -0.6, width, canGoPrev: true, canGoNext: true })).toBe(1)
  expect(decideSwipe({ offset: 8, velocity: 0.8, width, canGoPrev: true, canGoNext: true })).toBe(0)

  // Reversing direction mid-drag cancels instead of committing.
  expect(decideSwipe({ offset: 140, velocity: -0.5, width, canGoPrev: true, canGoNext: true })).toBe(0)
  expect(decideSwipe({ offset: -140, velocity: 0.5, width, canGoPrev: true, canGoNext: true })).toBe(0)

  // Rapid consecutive flick after catching an in-flight slide commits even if offset started behind center.
  expect(
    decideSwipe({
      offset: -20,
      dragDelta: 120,
      velocity: 0.85,
      width,
      canGoPrev: true,
      canGoNext: true,
    }),
  ).toBe(-1)
  expect(
    decideSwipe({
      offset: 20,
      dragDelta: -120,
      velocity: -0.85,
      width,
      canGoPrev: true,
      canGoNext: true,
    }),
  ).toBe(1)

  // Blocked boundaries never commit.
  expect(decideSwipe({ offset: 200, velocity: 1.0, width, canGoPrev: false, canGoNext: true })).toBe(0)
  expect(decideSwipe({ offset: -200, velocity: -1.0, width, canGoPrev: true, canGoNext: false })).toBe(0)
})

it('keeps settle durations crisp and under 300ms', () => {
  const full = settleDuration(360, 360, 0)
  const short = settleDuration(40, 360, 0)
  const flick = settleDuration(280, 360, 1.8)
  expect(full).toBeLessThan(0.3)
  expect(short).toBeLessThan(full)
  expect(flick).toBeLessThanOrEqual(full)
  expect(flick).toBeGreaterThanOrEqual(0.11)
})
