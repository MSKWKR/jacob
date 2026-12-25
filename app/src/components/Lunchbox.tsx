import { categoryLabel, t } from '../lib/locale'
import { treemap, type Rect } from '../lib/treemap'
import type { Summary } from '../lib/types'
import { CategoryIcon } from './CategoryTile'
import { categoryStyle } from './categoryStyle'
import { formatShare } from './format'

// The box is drawn 5 by 4 and is at least this many pixels wide on the narrowest supported phone.
const WIDTH = 5
const HEIGHT = 4
const MIN_PIXELS = 276

/** The compartments of a box with nothing in it. */
const EMPTY = treemap([46, 22, 18, 14], WIDTH, HEIGHT)

/** Rough width of the name in the tile's type size; CJK characters are about twice as wide. */
function textWidth(text: string): number {
  return Array.from(text).reduce((sum, char) => sum + (char.codePointAt(0)! > 0x2e80 ? 15 : 8), 0)
}

function place({ x, y, width, height }: Rect) {
  return {
    left: `${(x / WIDTH) * 100}%`,
    top: `${(y / HEIGHT) * 100}%`,
    width: `${(width / WIDTH) * 100}%`,
    height: `${(height / HEIGHT) * 100}%`,
  }
}

/** The month as a packed lunchbox: each category's compartment is as large as its share. */
export function Lunchbox({ summary }: { summary: Summary | undefined }) {
  const groups = summary?.by_category ?? []
  const rects = treemap(
    groups.map((group) => group.total),
    WIDTH,
    HEIGHT,
  )
  // Hidden from screen readers: the list below it gives the same split with exact amounts.
  return (
    <div className="lunchbox" aria-hidden="true">
      <div className="lunchbox-inside">
        {summary?.count === 0 &&
          EMPTY.map((rect) => (
            <div key={`${rect.x} ${rect.y}`} className="compartment" style={place(rect)}>
              <div className="filling vacant" />
            </div>
          ))}
        {groups.map(({ category, total }, i) => {
          const share = formatShare(total / summary!.total)
          const { width, height } = rects[i]
          const name = category === null ? t('Uncategorized', '未分類') : categoryLabel(category)
          const wide = (width / WIDTH) * MIN_PIXELS
          const high = (height / WIDTH) * MIN_PIXELS
          const named = wide >= textWidth(name) + 22 && high >= 56
          const icon = category !== null && wide >= 44 && high >= 44
          const style = category === null ? undefined : categoryStyle(category)
          return (
            <div key={category ?? ''} className="compartment" style={place(rects[i])}>
              <div
                className={style ? 'filling' : 'filling vacant'}
                style={style && { background: style.fill, color: style.ink }}
              >
                {named ? (
                  <>
                    <span className="portion">{share}</span>
                    <span>{name}</span>
                  </>
                ) : (
                  <>
                    {icon && <CategoryIcon category={category} />}
                    {icon && wide >= 62 && high >= 72 && (
                      <span className="portion">{share}</span>
                    )}
                  </>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}
