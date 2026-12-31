export type DragAxis = 'x' | 'y' | null
export type SwipeOutcome = -1 | 0 | 1

/** Pointer movement deadzone before locking horizontal swipe vs vertical scroll. */
export const DRAG_LOCK_PX = 5
/** Fraction of viewport width required to commit a slow drag. */
export const COMMIT_DISTANCE_RATIO = 0.25
/** Minimum release speed (px/ms) to commit a fast flick. */
export const COMMIT_VELOCITY_PX_PER_MS = 0.35
/** Minimum drag distance (px) in the flick direction to avoid accidental jitters. */
export const MIN_FLICK_DISTANCE_PX = 16

/**
 * Decides whether a pointer movement is a horizontal month swipe or a vertical page scroll.
 * Tolerates natural diagonal thumb arcs (~49° from horizontal) while keeping steeper drags scrolling vertically.
 */
export function resolveDragAxis(dx: number, dy: number): DragAxis {
  if (Math.hypot(dx, dy) < DRAG_LOCK_PX) return null
  return Math.abs(dx) >= Math.abs(dy) * 0.85 ? 'x' : 'y'
}

/** Smooth diminishing resistance when pulling past the earliest or latest allowed month. */
export function rubberBand(offset: number, dimension: number): number {
  if (offset === 0 || dimension <= 0) return 0
  const sign = Math.sign(offset)
  const distance = Math.abs(offset)
  const limit = dimension * 0.28
  return (sign * limit * distance) / (distance + limit / 0.35)
}

/**
 * Clamps or rubber-bands a raw horizontal drag offset (in px).
 * Positive offset pulls in the previous month from the left; negative pulls in the next month from the right.
 */
export function applyDragBounds(
  rawOffset: number,
  width: number,
  canGoPrev: boolean,
  canGoNext: boolean,
): number {
  if (width <= 0 || rawOffset === 0) return 0
  if (rawOffset > 0) {
    return canGoPrev ? Math.min(rawOffset, width) : rubberBand(rawOffset, width)
  }
  return canGoNext ? Math.max(rawOffset, -width) : rubberBand(rawOffset, width)
}

/**
 * Decides whether releasing a drag commits to the previous month (-1), next month (+1), or snaps back (0).
 * A strong velocity opposite to the current offset cancels the drag cleanly.
 * When `dragDelta` is provided (after catching an in-flight slide), a strong flick in the same direction
 * can advance immediately even if the catch started behind center.
 */
export function decideSwipe(params: {
  offset: number
  velocity: number
  width: number
  canGoPrev: boolean
  canGoNext: boolean
  dragDelta?: number
}): SwipeOutcome {
  const { offset, velocity, width, canGoPrev, canGoNext, dragDelta } = params
  if (width <= 0) return 0
  const distanceThreshold = width * COMMIT_DISTANCE_RATIO
  const delta = dragDelta ?? offset

  if (
    canGoPrev &&
    offset <= 0 &&
    velocity >= COMMIT_VELOCITY_PX_PER_MS &&
    delta >= distanceThreshold * 0.6
  ) {
    return -1
  }
  if (
    canGoNext &&
    offset >= 0 &&
    velocity <= -COMMIT_VELOCITY_PX_PER_MS &&
    delta <= -distanceThreshold * 0.6
  ) {
    return 1
  }
  if (canGoPrev && offset > 0) {
    if (velocity <= -COMMIT_VELOCITY_PX_PER_MS) return 0
    if (
      offset >= distanceThreshold ||
      (velocity >= COMMIT_VELOCITY_PX_PER_MS && offset >= MIN_FLICK_DISTANCE_PX)
    ) {
      return -1
    }
  }
  if (canGoNext && offset < 0) {
    if (velocity >= COMMIT_VELOCITY_PX_PER_MS) return 0
    if (
      offset <= -distanceThreshold ||
      (velocity <= -COMMIT_VELOCITY_PX_PER_MS && offset <= -MIN_FLICK_DISTANCE_PX)
    ) {
      return 1
    }
  }
  return 0
}

/**
 * Crisp settle duration in seconds (always under 300ms) tuned to remaining distance and release speed.
 */
export function settleDuration(remainingPx: number, width: number, velocityPxPerMs: number): number {
  if (width <= 0) return 0.2
  const dist = Math.abs(remainingPx)
  const ratio = Math.min(1, dist / width)
  let seconds = 0.14 + ratio * 0.09
  const speed = Math.abs(velocityPxPerMs)
  if (speed > 0.35) {
    const physicsTime = (dist / (speed * 1000)) * 1.35
    seconds = Math.min(seconds, Math.max(0.11, physicsTime))
  }
  return Number(seconds.toFixed(3))
}
