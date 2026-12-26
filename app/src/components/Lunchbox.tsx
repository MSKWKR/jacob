import { useRef } from 'react'
import { categoryLabel, t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import { treemap, type Rect } from '../lib/treemap'
import type { Summary } from '../lib/types'
import { CategoryIcon } from './CategoryTile'
import { categoryStyle } from './categoryStyle'
import { formatShare } from './format'

// Match the aspect ratio of .lunchbox-inside.
const WIDTH = 5
const HEIGHT = 4

/** The compartments of a box with nothing in it. */
const EMPTY = treemap([46, 22, 18, 14], WIDTH, HEIGHT)

function place({ x, y, width, height }: Rect) {
  // Treemap edges can fall a fraction short of the frame after floating-point sums.
  const right = x + width >= WIDTH - 1e-9
  const bottom = y + height >= HEIGHT - 1e-9
  const radius = (outer: boolean) => outer ? 'var(--corner)' : 'var(--square)'
  return {
    left: `${(x / WIDTH) * 100}%`,
    top: `${(y / HEIGHT) * 100}%`,
    width: `${(width / WIDTH) * 100}%`,
    height: `${(height / HEIGHT) * 100}%`,
    borderRadius: [
      radius(x === 0 && y === 0),
      radius(right && y === 0),
      radius(right && bottom),
      radius(x === 0 && bottom),
    ].join(' '),
  }
}

/** The month as a packed lunchbox: each category's compartment is as large as its share. */
export function Lunchbox({ summary }: { summary: Summary | undefined }) {
  const inside = useRef<HTMLDivElement>(null)
  const previousMonth = useRef(summary?.month)
  const groups = summary?.by_category ?? []
  const rects = treemap(
    groups.map((group) => group.total),
    WIDTH,
    HEIGHT,
  )

  useGSAP(
    () => {
      const previous = previousMonth.current
      previousMonth.current = summary?.month
      if (!previous || !summary?.count || previous === summary.month || prefersReducedMotion()) return
      if (document.activeElement?.matches('.months button:focus-visible')) return

      // Categories can trade places or disappear. Keep every tile inside its new bounds.
      gsap.from('.compartment[data-key]', {
        scale: 0.97,
        opacity: 0.8,
        duration: 0.18,
        ease: MOTION.easeOut,
        clearProps: 'transform,opacity',
      })
    },
    { scope: inside, dependencies: [summary?.month], revertOnUpdate: true },
  )

  // Hidden from screen readers: the list below it gives the same split with exact amounts.
  return (
    <div className="lunchbox" aria-hidden="true">
      <div ref={inside} className="lunchbox-inside">
        {summary?.count === 0 &&
          EMPTY.map((rect) => (
            <div key={`${rect.x} ${rect.y}`} className="compartment" style={place(rect)}>
              <div className="filling vacant" />
            </div>
          ))}
        {groups.map(({ category, total }, i) => {
          const share = formatShare(total / summary!.total)
          const name = category === null ? t('Uncategorized', '未分類') : categoryLabel(category)
          const style = category === null ? undefined : categoryStyle(category)
          const key = category ?? '__uncategorized'
          return (
            <div key={key} data-key={key} className="compartment" style={place(rects[i])}>
              <div
                className={style ? 'filling' : 'filling vacant'}
                data-category={import.meta.env.MODE === 'demo' ? category : undefined}
                style={import.meta.env.MODE === 'demo' ? undefined : style && { background: style.fill, color: style.ink }}
              >
                {category !== null && <CategoryIcon category={category} />}
                <span className="portion">{share}</span>
                <span className="category-name">{name}</span>
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
