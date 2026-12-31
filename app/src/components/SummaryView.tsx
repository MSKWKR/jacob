import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from 'react'
import { monthOf } from '../lib/dates'
import { categoryLabel, t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import { recentEntries, summaryForMonth } from '../lib/queries'
import type { Summary } from '../lib/types'
import { CategoryTile } from './CategoryTile'
import {
  formatAmount,
  formatMonth,
  formatShare,
  MIN_PICKER_YEAR,
  shiftMonth,
  yearMonth,
} from './format'
import { Icon } from './Icon'
import { Lunchbox } from './Lunchbox'
import { MonthPickerSheet } from './MonthPickerSheet'
import {
  applyDragBounds,
  decideSwipe,
  resolveDragAxis,
  settleDuration,
  type DragAxis,
  type SwipeOutcome,
} from './summarySwipe'
import { useCachedLiveQuery, warmQuery } from './useCachedLiveQuery'

interface DragState {
  pointerId: number
  startX: number
  startY: number
  startOffset: number
  axis: DragAxis
  lastX: number
  lastTime: number
  velocity: number
}

function PreviewSlide({ month, summary }: { month: string; summary: Summary | undefined }) {
  return (
    <div className="summary-slide summary-slide-preview" aria-hidden="true" inert={true}>
      <div className="summary-month-head">
        <p className="summary-month-preview">{formatMonth(month)}</p>
      </div>
      {summary ? (
        <p className="summary-preview-total">
          <span>
            {t(
              `Total, ${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}`,
              `共 ${summary.count} 筆支出`,
            )}
          </span>
          <span className="num">NT${formatAmount(summary.total)}</span>
        </p>
      ) : (
        <p className="summary-preview-total">
          <span>&nbsp;</span>
          <span className="num">&nbsp;</span>
        </p>
      )}
      <Lunchbox summary={summary} animate={false} />
    </div>
  )
}

export function SummaryView({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [carousel, setCarousel] = useState<'idle' | 'dragging' | 'animating'>('idle')
  const [changeSource, setChangeSource] = useState<'jump' | 'slide'>('jump')

  const current = monthOf(today)
  const month = chosen ?? current
  const newest = useCachedLiveQuery(
    'latestEntry',
    async () => (await recentEntries(1)).entries[0] ?? null,
  )
  const latest = newest && monthOf(newest.occurred_on) > current ? newest.occurred_on : today
  const latestMonth = monthOf(latest)
  const minMonth = yearMonth(MIN_PICKER_YEAR, 1)

  const canGoPrev = month > minMonth
  const canGoNext = month < latestMonth
  const prevMonth = canGoPrev ? shiftMonth(month, -1) : null
  const nextMonth = canGoNext ? shiftMonth(month, 1) : null

  const summary = useCachedLiveQuery(
    `summary:${month}`,
    () => summaryForMonth(month),
    [month],
  )
  const prevSummary = useCachedLiveQuery(
    prevMonth ? `summary:${prevMonth}` : 'summary:none',
    () => (prevMonth ? summaryForMonth(prevMonth) : undefined),
    [prevMonth],
  )
  const nextSummary = useCachedLiveQuery(
    nextMonth ? `summary:${nextMonth}` : 'summary:none',
    () => (nextMonth ? summaryForMonth(nextMonth) : undefined),
    [nextMonth],
  )

  const prevData = prevMonth && prevSummary?.month === prevMonth ? prevSummary : undefined
  const nextData = nextMonth && nextSummary?.month === nextMonth ? nextSummary : undefined

  // Dexie keeps the previous result while loading an uncached month. Swap date, figures and chart together.
  const displayedMonth = summary?.month ?? month

  const lid = useRef<HTMLDivElement>(null)
  const plate = useRef<HTMLDivElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const previousLidMonth = useRef(summary?.month)
  const previousPlateMonth = useRef(summary?.month)

  const offsetRef = useRef(0)
  const tweenRef = useRef<gsap.core.Tween | null>(null)
  const dragRef = useRef<DragState | null>(null)
  const pendingDirRef = useRef<-1 | 1 | null>(null)
  const queuedSlideRef = useRef<-1 | 1 | null>(null)
  const pendingLayoutOffsetRef = useRef<number | null>(null)
  const suppressClickRef = useRef(false)
  const clickTimerRef = useRef<number | null>(null)

  const applyTrackOffset = (px: number) => {
    offsetRef.current = px
    if (track.current) {
      track.current.style.transform = `translate3d(${px}px, 0, 0)`
    }
  }

  const clearTrackTransform = () => {
    offsetRef.current = 0
    if (track.current) {
      track.current.style.transform = ''
    }
  }

  const stopTween = () => {
    if (tweenRef.current) {
      tweenRef.current.kill()
      tweenRef.current = null
    }
  }

  const commitMonth = (next: string, source: 'jump' | 'slide') => {
    setChangeSource(source)
    setChosen(next === current ? null : next)
  }

  const animateTrack = (outcome: SwipeOutcome, velocity: number) => {
    const width = viewport.current?.clientWidth ?? 0
    const targetX = outcome === -1 ? width : outcome === 1 ? -width : 0
    const remaining = targetX - offsetRef.current

    stopTween()

    if (Math.abs(remaining) < 0.5 || prefersReducedMotion() || width <= 0) {
      pendingDirRef.current = null
      if (outcome !== 0) {
        pendingLayoutOffsetRef.current = 0
        commitMonth(shiftMonth(month, outcome), 'slide')
      } else {
        clearTrackTransform()
      }
      setCarousel('idle')
      return
    }

    pendingDirRef.current = outcome === 0 ? null : outcome
    const proxy = { x: offsetRef.current }
    const duration = settleDuration(remaining, width, velocity)

    tweenRef.current = gsap.to(proxy, {
      x: targetX,
      duration,
      ease: MOTION.easeOut,
      onUpdate: () => {
        applyTrackOffset(proxy.x)
      },
      onComplete: () => {
        tweenRef.current = null
        pendingDirRef.current = null
        if (outcome !== 0) {
          pendingLayoutOffsetRef.current = 0
          commitMonth(shiftMonth(month, outcome), 'slide')
        } else {
          clearTrackTransform()
        }
        setCarousel('idle')
      },
    })
  }

  useLayoutEffect(() => {
    if (pendingLayoutOffsetRef.current !== null) {
      const nextOffset = pendingLayoutOffsetRef.current
      pendingLayoutOffsetRef.current = null
      if (nextOffset === 0) {
        clearTrackTransform()
      } else {
        applyTrackOffset(nextOffset)
      }
    }

    if (queuedSlideRef.current !== null && carousel === 'animating') {
      const dir = queuedSlideRef.current
      queuedSlideRef.current = null
      animateTrack(dir, 0)
    }
  })

  // Pre-warm 2–3 months ahead in both directions so rapid multi-month swipes render immediately.
  useEffect(() => {
    for (const delta of [-2, -3, 2, 3]) {
      const target = shiftMonth(month, delta)
      if (target >= minMonth && target <= latestMonth) {
        void warmQuery(`summary:${target}`, () => summaryForMonth(target))
      }
    }
  }, [month, minMonth, latestMonth])

  useEffect(() => {
    const el = viewport.current
    if (!el) return

    let startX = 0
    let startY = 0
    let axis: DragAxis = null

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        axis = null
        return
      }
      const touch = event.touches[0]
      startX = touch.clientX
      startY = touch.clientY
      axis = tweenRef.current ? 'x' : null
    }

    const onTouchMove = (event: TouchEvent) => {
      if (event.touches.length !== 1) return
      if (axis === 'y') return
      // Once locked horizontally, block native vertical scrolling so diagonal thumb drift
      // never causes the browser to hijack the swipe and fire pointercancel mid-gesture.
      if (axis === 'x' || dragRef.current?.axis === 'x') {
        axis = 'x'
        if (event.cancelable) event.preventDefault()
        return
      }
      const touch = event.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      const resolved = resolveDragAxis(dx, dy)
      if (resolved === null) {
        // Stop iOS Safari from latching vertical scroll on an early horizontal-leaning touchmove.
        if (Math.abs(dx) >= 3 && Math.abs(dx) >= Math.abs(dy) * 0.85 && event.cancelable) {
          event.preventDefault()
        }
        return
      }
      axis = resolved
      if (axis === 'x' && event.cancelable) {
        event.preventDefault()
      }
    }

    const reset = () => {
      axis = null
    }

    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', reset, { passive: true })
    el.addEventListener('touchcancel', reset, { passive: true })
    return () => {
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', reset)
      el.removeEventListener('touchcancel', reset)
    }
  }, [])

  useEffect(() => {
    return () => {
      stopTween()
      if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current)
    }
  }, [])

  useGSAP(
    () => {
      const previous = previousLidMonth.current
      previousLidMonth.current = summary?.month
      if (
        changeSource !== 'jump' ||
        !previous ||
        !summary ||
        previous === summary.month ||
        prefersReducedMotion()
      ) {
        return
      }
      if (document.activeElement?.matches('.month-nav:focus-visible')) return

      gsap.from('.total', {
        opacity: 0.45,
        duration: 0.18,
        ease: MOTION.easeOut,
        clearProps: 'opacity',
      })
    },
    { scope: lid, dependencies: [summary?.month, changeSource], revertOnUpdate: true },
  )

  useGSAP(
    () => {
      const previous = previousPlateMonth.current
      previousPlateMonth.current = summary?.month
      if (!previous || !summary || previous === summary.month || prefersReducedMotion()) return
      if (!plate.current) return

      gsap.from(plate.current, {
        opacity: 0.65,
        duration: 0.15,
        ease: MOTION.easeOut,
        clearProps: 'opacity',
      })
    },
    { scope: plate, dependencies: [summary?.month], revertOnUpdate: true },
  )

  const pickFromSheet = (next: string) => {
    stopTween()
    pendingDirRef.current = null
    queuedSlideRef.current = null
    pendingLayoutOffsetRef.current = null
    dragRef.current = null
    clearTrackTransform()
    setCarousel('idle')
    commitMonth(next, 'jump')
  }

  const go = (by: -1 | 1) => {
    dragRef.current = null

    if (pendingDirRef.current !== null) {
      const inFlight = pendingDirRef.current
      stopTween()
      if (inFlight === -by) {
        // Reversing mid-slide glides smoothly back to the starting month.
        pendingDirRef.current = null
        animateTrack(0, 0)
        return
      }
      // Rapid repeated clicks finish the in-flight month immediately and chain the next slide.
      const landed = shiftMonth(month, inFlight)
      const nextAfter = shiftMonth(landed, by)
      pendingDirRef.current = null
      pendingLayoutOffsetRef.current = 0
      if (nextAfter < minMonth || nextAfter > latestMonth || prefersReducedMotion()) {
        queuedSlideRef.current = null
        commitMonth(landed < minMonth ? minMonth : landed > latestMonth ? latestMonth : landed, 'slide')
        setCarousel('idle')
      } else {
        queuedSlideRef.current = by
        commitMonth(landed, 'slide')
        setCarousel('animating')
      }
      return
    }

    const next = shiftMonth(month, by)
    if (next < minMonth || next > latestMonth) return

    const width = viewport.current?.clientWidth ?? 0
    if (prefersReducedMotion() || width <= 0) {
      commitMonth(next, 'slide')
      return
    }

    if (carousel === 'idle') {
      queuedSlideRef.current = by
      setCarousel('animating')
    } else {
      animateTrack(by, 0)
    }
  }

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    if (!canGoPrev && !canGoNext) return

    const now = performance.now()
    if (tweenRef.current) {
      const inFlight = pendingDirRef.current
      const width = viewport.current?.clientWidth ?? 0
      stopTween()
      pendingDirRef.current = null
      queuedSlideRef.current = null
      suppressClickRef.current = true

      // If catching a slide that was already settling into an adjacent month, hand off
      // to that month immediately at the exact same visual position so fast consecutive
      // swipes can keep pulling in the next month without hitting a wall.
      let startOffset = offsetRef.current
      if (inFlight !== null && width > 0) {
        const landed = shiftMonth(month, inFlight)
        if (landed >= minMonth && landed <= latestMonth) {
          startOffset = offsetRef.current - (inFlight === -1 ? width : -width)
          pendingLayoutOffsetRef.current = startOffset
          commitMonth(landed, 'slide')
        }
      }

      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startOffset,
        axis: 'x',
        lastX: event.clientX,
        lastTime: now,
        velocity: 0,
      }
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }
      setCarousel('dragging')
      return
    }

    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startOffset: 0,
      axis: null,
      lastX: event.clientX,
      lastTime: now,
      velocity: 0,
    }
  }

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return

    if (drag.axis === null) {
      const axis = resolveDragAxis(event.clientX - drag.startX, event.clientY - drag.startY)
      if (axis === null) return
      if (axis === 'y') {
        dragRef.current = null
        return
      }
      drag.axis = 'x'
      drag.startX = event.clientX
      drag.lastX = event.clientX
      drag.lastTime = performance.now()
      drag.velocity = 0
      suppressClickRef.current = true
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // Synthetic pointer events in tests may not support capture.
      }
      setCarousel('dragging')
      return
    }

    const now = performance.now()
    const dt = now - drag.lastTime
    if (dt > 0) {
      const instant = (event.clientX - drag.lastX) / dt
      drag.velocity = dt > 80 ? instant : drag.velocity * 0.35 + instant * 0.65
      drag.lastX = event.clientX
      drag.lastTime = now
    }

    const width = viewport.current?.clientWidth ?? 0
    const rawOffset = drag.startOffset + (event.clientX - drag.startX)
    const bounded = applyDragBounds(rawOffset, width, canGoPrev, canGoNext)
    if (pendingLayoutOffsetRef.current !== null) {
      // Wait for the handoff commit to swap the active slide before painting the new offset.
      pendingLayoutOffsetRef.current = bounded
      offsetRef.current = bounded
      return
    }
    applyTrackOffset(bounded)
  }

  const handlePointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || event.pointerId !== drag.pointerId) return

    try {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore release failures when capture was not active.
    }

    const wasDragging = drag.axis === 'x'
    const lastTime = drag.lastTime
    const lastVelocity = drag.velocity
    const dragDelta = offsetRef.current - drag.startOffset
    dragRef.current = null

    if (!wasDragging) return

    if (clickTimerRef.current !== null) window.clearTimeout(clickTimerRef.current)
    clickTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false
      clickTimerRef.current = null
    }, 0)

    if (event.type === 'pointercancel') {
      setCarousel('animating')
      animateTrack(0, 0)
      return
    }

    const width = viewport.current?.clientWidth ?? 0
    const velocity = performance.now() - lastTime > 100 ? 0 : lastVelocity
    const outcome = decideSwipe({
      offset: offsetRef.current,
      dragDelta,
      velocity,
      width,
      canGoPrev,
      canGoNext,
    })

    setCarousel('animating')
    animateTrack(outcome, velocity)
  }

  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return
    suppressClickRef.current = false
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current)
      clickTimerRef.current = null
    }
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <>
      <div ref={lid} className="lid summary-lid">
        <button
          type="button"
          className="month-nav month-nav-prev"
          aria-label={t('Previous month', '上個月')}
          disabled={!canGoPrev}
          onClick={() => go(-1)}
        >
          <Icon name="previous" />
        </button>
        <div
          ref={viewport}
          className="summary-viewport"
          data-swipeable={canGoPrev || canGoNext ? 'true' : undefined}
          data-dragging={carousel === 'dragging' ? 'true' : undefined}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onClickCapture={handleClickCapture}
        >
          <div ref={track} className="summary-track">
            {carousel !== 'idle' && canGoPrev && prevMonth && (
              <div className="summary-slide-slot summary-slide-slot-prev">
                <PreviewSlide month={prevMonth} summary={prevData} />
              </div>
            )}
            <div className="summary-slide summary-slide-active">
              <div className="summary-month-head">
                <h2 aria-live="polite">
                  <button
                    type="button"
                    className="month-trigger"
                    aria-haspopup="dialog"
                    aria-expanded={picking}
                    aria-label={t(
                      `${formatMonth(displayedMonth)}, choose month or year`,
                      `${formatMonth(displayedMonth)}，選擇月份或年份`,
                    )}
                    onClick={() => setPicking(true)}
                  >
                    {formatMonth(displayedMonth)}
                  </button>
                </h2>
              </div>
              {summary && (
                <p className="total">
                  <span>
                    {t(
                      `Total, ${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}`,
                      `共 ${summary.count} 筆支出`,
                    )}
                  </span>
                  <span className="num">NT${formatAmount(summary.total)}</span>
                </p>
              )}
              <Lunchbox summary={summary} animate={changeSource === 'jump'} />
            </div>
            {carousel !== 'idle' && canGoNext && nextMonth && (
              <div className="summary-slide-slot summary-slide-slot-next">
                <PreviewSlide month={nextMonth} summary={nextData} />
              </div>
            )}
          </div>
        </div>
        <button
          type="button"
          className="month-nav month-nav-next"
          aria-label={t('Next month', '下個月')}
          disabled={!canGoNext}
          onClick={() => go(1)}
        >
          <Icon name="next" />
        </button>
      </div>
      <div ref={plate} className="plate">
        {summary && <h2>{t('By category', '類別支出')}</h2>}
        {summary && summary.count === 0 && (
          <p className="empty">
            {t(
              `No entries in ${formatMonth(displayedMonth)}. On the Entries tab, type`,
              `${formatMonth(displayedMonth)}沒有支出。到「記帳」輸入`,
            )}{' '}
            <strong>{t('chicken bento 90', '雞腿便當 90')}</strong>{' '}
            {t('to add one.', '即可新增。')}
          </p>
        )}
        {summary && summary.count > 0 && (
          <ul className="totals">
            {summary.by_category.map((group) => (
              <li key={group.category ?? ''}>
                <CategoryTile category={group.category} />
                <span className="item">
                  {group.category === null
                    ? t('Uncategorized', '未分類')
                    : categoryLabel(group.category)}
                  <span className="meta">
                    {t(
                      `${group.count} ${group.count === 1 ? 'entry' : 'entries'}`,
                      `${group.count} 筆支出`,
                    )}
                  </span>
                </span>
                <span className="share num">{formatShare(group.total / summary.total)}</span>
                <span className="num">NT${formatAmount(group.total)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {picking && (
        <MonthPickerSheet
          selected={month}
          current={current}
          latest={latestMonth}
          onSelect={pickFromSheet}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
