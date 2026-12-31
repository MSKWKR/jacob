import { categoryLabel, t } from '../lib/locale'
import { useRef, useState } from 'react'
import { monthOf } from '../lib/dates'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import { summaryForMonth, recentEntries } from '../lib/queries'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatMonth, formatShare, MIN_PICKER_YEAR, shiftMonth, yearMonth } from './format'
import { Icon } from './Icon'
import { Lunchbox } from './Lunchbox'
import { MonthPickerSheet } from './MonthPickerSheet'
import { useCachedLiveQuery } from './useCachedLiveQuery'

export function SummaryView({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const current = monthOf(today)
  const month = chosen ?? current
  const newest = useCachedLiveQuery(
    'latestEntry',
    async () => (await recentEntries(1)).entries[0] ?? null,
  )
  const latest = newest && monthOf(newest.occurred_on) > current ? newest.occurred_on : today
  const latestMonth = monthOf(latest)
  const summary = useCachedLiveQuery(
    `summary:${month}`,
    () => summaryForMonth(month),
    [month],
  )
  // Dexie keeps the previous result while loading. Swap the date, figures and chart together.
  const displayedMonth = summary?.month ?? month
  const lid = useRef<HTMLDivElement>(null)
  const previousMonth = useRef(summary?.month)

  useGSAP(
    () => {
      const previous = previousMonth.current
      previousMonth.current = summary?.month
      if (!previous || !summary || previous === summary.month || prefersReducedMotion()) return
      if (document.activeElement?.matches('.months button:focus-visible')) return

      gsap.from('.total', {
        opacity: 0.45,
        duration: 0.18,
        ease: MOTION.easeOut,
        clearProps: 'opacity',
      })
    },
    { scope: lid, dependencies: [summary?.month], revertOnUpdate: true },
  )

  const pick = (next: string) => {
    setChosen(next === current ? null : next)
  }

  const go = (by: number) => {
    pick(shiftMonth(month, by))
  }

  return (
    <>
      <div ref={lid} className="lid">
        <div className="months">
          <button
            type="button"
            aria-label={t('Previous month', '上個月')}
            disabled={month <= yearMonth(MIN_PICKER_YEAR, 1)}
            onClick={() => go(-1)}
          >
            <Icon name="previous" />
          </button>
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
          <button
            type="button"
            aria-label={t('Next month', '下個月')}
            disabled={month >= latestMonth}
            onClick={() => go(1)}
          >
            <Icon name="next" />
          </button>
        </div>
        {summary && (
          <p className="total">
            <span>
              {t(`Total, ${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}`, `共 ${summary.count} 筆支出`)}
            </span>
            <span className="num">NT${formatAmount(summary.total)}</span>
          </p>
        )}
        <Lunchbox summary={summary} />
      </div>
      <div className="plate">
        {summary && (
          <h2>{t('By category', '類別支出')}</h2>
        )}
        {summary && summary.count === 0 && (
          <p className="empty">
            {t(`No entries in ${formatMonth(displayedMonth)}. On the Entries tab, type`, `${formatMonth(displayedMonth)}沒有支出。到「記帳」輸入`)}{' '}
            <strong>{t('chicken bento 90', '雞腿便當 90')}</strong> {t('to add one.', '即可新增。')}
          </p>
        )}
        {summary && summary.count > 0 && (
          <ul className="totals">
            {summary.by_category.map((group) => (
              <li key={group.category ?? ''}>
                <CategoryTile category={group.category} />
                <span className="item">
                  {group.category === null ? t('Uncategorized', '未分類') : categoryLabel(group.category)}
                  <span className="meta">
                    {t(`${group.count} ${group.count === 1 ? 'entry' : 'entries'}`, `${group.count} 筆支出`)}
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
          onSelect={pick}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
