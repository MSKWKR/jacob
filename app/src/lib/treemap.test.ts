import { describe, expect, it } from 'vitest'
import { treemap } from './treemap'

const area = (r: { width: number; height: number }) => r.width * r.height

describe('treemap', () => {
  it('gives nothing for no values and the whole box for one', () => {
    expect(treemap([], 5, 4)).toEqual([])
    expect(treemap([90], 5, 4)).toEqual([{ x: 0, y: 0, width: 5, height: 4 }])
  })

  it.each([
    [[1, 1]],
    [[18000, 4200, 2600, 1290, 900, 640, 420, 300, 65, 35, 10]],
    [[1000000, 1, 0.01]],
    [[5, 5, 5, 5, 5, 5, 5]],
  ])('fills the box in proportion without overlaps: %j', (values) => {
    const total = values.reduce((a, b) => a + b, 0)
    const rects = treemap(values, 5, 4)
    expect(rects).toHaveLength(values.length)
    rects.forEach((r, i) => {
      expect(area(r) / 20).toBeCloseTo(values[i] / total, 9)
      expect(r.x).toBeGreaterThanOrEqual(-1e-9)
      expect(r.y).toBeGreaterThanOrEqual(-1e-9)
      expect(r.x + r.width).toBeLessThanOrEqual(5 + 1e-9)
      expect(r.y + r.height).toBeLessThanOrEqual(4 + 1e-9)
      for (const other of rects.slice(i + 1)) {
        const overlapX = Math.min(r.x + r.width, other.x + other.width) - Math.max(r.x, other.x)
        const overlapY = Math.min(r.y + r.height, other.y + other.height) - Math.max(r.y, other.y)
        expect(Math.min(overlapX, overlapY)).toBeLessThan(1e-9)
      }
    })
  })
})
