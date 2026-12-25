export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The least square-like side ratio in a row of `areas` laid along `side`. */
function worstRatio(areas: number[], side: number): number {
  const depth = areas.reduce((sum, area) => sum + area, 0) / side
  return Math.max(...areas.map((area) => Math.max(area / depth ** 2, depth ** 2 / area)))
}

/**
 * Squarified treemap: splits a `width` by `height` box into one rectangle per value, with areas
 * proportional to the values. Values must be positive and sorted from large to small.
 */
export function treemap(values: readonly number[], width: number, height: number): Rect[] {
  const total = values.reduce((sum, value) => sum + value, 0)
  const areas = values.map((value) => (value / total) * width * height)
  const rects: Rect[] = []
  const free = { x: 0, y: 0, width, height }

  for (let start = 0; start < areas.length; ) {
    const side = Math.min(free.width, free.height)
    let end = start + 1
    while (
      end < areas.length &&
      worstRatio(areas.slice(start, end + 1), side) <= worstRatio(areas.slice(start, end), side)
    ) {
      end++
    }
    const row = areas.slice(start, end)
    const depth = row.reduce((sum, area) => sum + area, 0) / side
    const across = free.width >= free.height
    let offset = 0
    for (const area of row) {
      const length = area / depth
      rects.push(
        across
          ? { x: free.x, y: free.y + offset, width: depth, height: length }
          : { x: free.x + offset, y: free.y, width: length, height: depth },
      )
      offset += length
    }
    if (across) {
      free.x += depth
      free.width -= depth
    } else {
      free.y += depth
      free.height -= depth
    }
    start = end
  }
  return rects
}
