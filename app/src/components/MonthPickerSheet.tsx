import { useRef, useState } from 'react'
import { t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import {
  formatMonth,
  formatMonthShort,
  formatYear,
  MIN_PICKER_YEAR,
  YEAR_PAGE_SIZE,
  yearMonth,
  yearPage,
  yearPageEnd,
} from './format'
import { Icon } from './Icon'
import { useSheet } from './useSheet'

const MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const

export function MonthPickerSheet({
  selected,
  current,
  latest,
  onSelect,
  onClose,
}: {
  selected: string
  current: string
  latest: string
  onSelect: (month: string) => void
  onClose: () => void
}) {
  const selectedYear = Number(selected.slice(0, 4))
  const currentYear = Number(current.slice(0, 4))
  const latestYear = Number(latest.slice(0, 4))
  const [viewYear, setViewYear] = useState(selectedYear)
  const [mode, setMode] = useState<'months' | 'years'>('months')
  const [pageEnd, setPageEnd] = useState(() => yearPageEnd(selectedYear, latestYear))
  const { dialogProps, heading, requestClose } = useSheet(onClose)
  const body = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const prevMode = useRef(mode)

  useGSAP(
    () => {
      const previous = prevMode.current
      prevMode.current = mode
      if (previous === mode) return

      const reduced = prefersReducedMotion()
      const goingToYears = mode === 'years'
      if (grid.current) {
        gsap.fromTo(
          grid.current,
          reduced ? { opacity: 0.45 } : { opacity: 0, scale: goingToYears ? 0.96 : 1.04 },
          {
            opacity: 1,
            scale: 1,
            duration: reduced ? 0.14 : 0.18,
            ease: MOTION.easeOut,
            overwrite: 'auto',
            clearProps: 'transform,opacity',
          },
        )
      }
      if (heading.current) {
        gsap.fromTo(
          heading.current,
          reduced ? { opacity: 0.5 } : { opacity: 0.4, y: goingToYears ? -3 : 3 },
          {
            opacity: 1,
            y: 0,
            duration: 0.16,
            ease: MOTION.easeOut,
            overwrite: 'auto',
            clearProps: 'transform,opacity',
          },
        )
      }
    },
    { scope: body, dependencies: [mode] },
  )

  function pick(month: string) {
    setViewYear(Number(month.slice(0, 4)))
    onSelect(month)
  }

  function toggleMode() {
    if (mode === 'months') {
      setPageEnd(yearPageEnd(viewYear, latestYear))
      setMode('years')
    } else {
      setMode('months')
    }
  }

  const years = yearPage(Math.min(pageEnd, latestYear))
  const rangeStart = years[0] ?? MIN_PICKER_YEAR
  const rangeEnd = years[years.length - 1] ?? latestYear
  const rangeLabel =
    rangeStart === rangeEnd ? formatYear(rangeStart) : `${rangeStart} ~ ${rangeEnd}`

  return (
    <dialog
      {...dialogProps}
      className="sheet month-picker"
      aria-labelledby="month-picker-title"
    >
      <div ref={body}>
        <div className="month-picker-head">
          <h2 id="month-picker-title" ref={heading} tabIndex={-1}>
            {mode === 'months' ? t('Select month', '選擇月份') : t('Select year', '選擇年份')}
          </h2>
          <button
            type="button"
            className="icon-button"
            aria-label={t('Close', '關閉')}
            onClick={() => requestClose()}
          >
            <Icon name="close" />
          </button>
        </div>

        <div className="month-picker-nav">
          {mode === 'months' ? (
            <>
              <button
                type="button"
                aria-label={t('Previous year', '上一年')}
                disabled={viewYear <= MIN_PICKER_YEAR}
                onClick={() => setViewYear(viewYear - 1)}
              >
                <Icon name="previous" />
              </button>
              <button
                type="button"
                className="month-picker-year"
                aria-expanded={false}
                aria-label={t(
                  `${formatYear(viewYear)}, choose year`,
                  `${formatYear(viewYear)}，選擇年份`,
                )}
                onClick={toggleMode}
              >
                <span>{formatYear(viewYear)}</span>
                <Icon name="down" />
              </button>
              <button
                type="button"
                aria-label={t('Next year', '下一年')}
                disabled={viewYear >= latestYear}
                onClick={() => setViewYear(viewYear + 1)}
              >
                <Icon name="next" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                aria-label={t('Earlier years', '更早年份')}
                disabled={rangeStart <= MIN_PICKER_YEAR}
                onClick={() => setPageEnd(rangeStart - 1)}
              >
                <Icon name="previous" />
              </button>
              <button
                type="button"
                className="month-picker-year"
                aria-expanded={true}
                aria-label={t(
                  `${rangeLabel}, back to months`,
                  `${rangeLabel}，返回月份`,
                )}
                onClick={toggleMode}
              >
                <span>{rangeLabel}</span>
                <Icon name="down" />
              </button>
              <button
                type="button"
                aria-label={t('Later years', '較近年份')}
                disabled={rangeEnd >= latestYear}
                onClick={() => setPageEnd(Math.min(latestYear, pageEnd + YEAR_PAGE_SIZE))}
              >
                <Icon name="next" />
              </button>
            </>
          )}
        </div>

        <div ref={grid}>
          {mode === 'months' ? (
            <div
              className="month-picker-grid"
              role="group"
              aria-label={t(`Months in ${formatYear(viewYear)}`, `${formatYear(viewYear)}的月份`)}
            >
              {MONTHS.map((m) => {
                const value = yearMonth(viewYear, m)
                const isSelected = value === selected
                const isCurrent = value === current
                return (
                  <button
                    key={value}
                    type="button"
                    className="month-picker-cell"
                    disabled={value > latest}
                    aria-label={formatMonth(value)}
                    aria-pressed={isSelected}
                    aria-current={isCurrent ? 'date' : undefined}
                    data-current={isCurrent ? 'true' : undefined}
                    onClick={() => pick(value)}
                  >
                    {formatMonthShort(value)}
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="month-picker-grid" role="group" aria-label={t('Years', '年份')}>
              {years.map((year) => {
                const isSelected = year === viewYear
                const isCurrent = year === currentYear
                return (
                  <button
                    key={year}
                    type="button"
                    className="month-picker-cell"
                    aria-label={formatYear(year)}
                    aria-pressed={isSelected}
                    aria-current={isCurrent ? 'date' : undefined}
                    data-current={isCurrent ? 'true' : undefined}
                    onClick={() => {
                      setViewYear(year)
                      setMode('months')
                    }}
                  >
                    {year}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div
          className="month-picker-footer-wrap"
          data-open={mode === 'months' ? 'true' : 'false'}
          aria-hidden={mode !== 'months'}
          inert={mode !== 'months'}
        >
          <div className="month-picker-footer">
            <button
              type="button"
              disabled={selected === current && viewYear === currentYear}
              onClick={() => pick(current)}
            >
              {t('This month', '本月')}
            </button>
            <button type="button" className="primary" onClick={() => requestClose()}>
              {t('Done', '完成')}
            </button>
          </div>
        </div>
      </div>
    </dialog>
  )
}
