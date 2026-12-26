import { categoryLabel, t } from '../lib/locale'
import { useState } from 'react'
import { monthOf } from '../lib/dates'
import { entriesForMonth, recentEntries } from '../lib/queries'
import { summarize } from '../lib/summarize'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatMonth, formatShare, shiftMonth } from './format'
import { Lunchbox } from './Lunchbox'
import { useCachedLiveQuery } from './useCachedLiveQuery'

const demo = import.meta.env.MODE === 'demo'

function Chevron({ path }: { path: string }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d={path} />
    </svg>
  )
}

export function SummaryView({ today }: { today: string }) {
  const [chosen, setChosen] = useState<string | null>(null)
  const current = monthOf(today)
  const month = chosen ?? current
  const newest = useCachedLiveQuery(
    'latestEntry',
    async () => (await recentEntries(1)).entries[0] ?? null,
  )
  const latest = newest && monthOf(newest.occurred_on) > current ? newest.occurred_on : today
  const summary = useCachedLiveQuery(
    `summary:${month}`,
    async () => summarize(await entriesForMonth(month), month),
    [month],
  )
  // Dexie keeps the previous result while loading. Swap the date, figures and chart together.
  const displayedMonth = summary?.month ?? month

  const go = (by: number) => {
    const next = shiftMonth(month, by)
    setChosen(next === current ? null : next)
  }

  return (
    <>
      <div className="lid">
        <div className="months">
          <button type="button" aria-label={t('Previous month', '上個月')} onClick={() => go(-1)}>
            <Chevron path="M14.5 5.5L8 12l6.5 6.5" />
          </button>
          <h2 aria-live="polite">{formatMonth(displayedMonth)}</h2>
          <button
            type="button"
            aria-label={t('Next month', '下個月')}
            disabled={month >= monthOf(latest)}
            onClick={() => go(1)}
          >
            <Chevron path="M9.5 5.5L16 12l-6.5 6.5" />
          </button>
        </div>
        {summary && (
          <p className="total">
            <span>
              {t(`Total, ${summary.count} ${summary.count === 1 ? 'entry' : 'entries'}`, `共 ${summary.count} 筆支出`)}
            </span>
            <span className="num">{demo && 'NT$'}{formatAmount(summary.total)}</span>
          </p>
        )}
        {(!demo || summary?.count !== 0) && <Lunchbox summary={summary} />}
      </div>
      <div className="plate">
        {demo && summary && (
          <h2>{t('By category', '類別支出')}</h2>
        )}
        {demo && summary?.count === 0 && (
          <p className="empty">{t('No entries for this month.', '這個月沒有支出。')}</p>
        )}
        {!demo && summary && summary.count === 0 && (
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
                  {demo && <span className="meta">
                    {t(`${group.count} ${group.count === 1 ? 'entry' : 'entries'}`, `${group.count} 筆支出`)}
                  </span>}
                </span>
                <span className="share num">{formatShare(group.total / summary.total)}</span>
                <span className="num">{demo && 'NT$'}{formatAmount(group.total)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  )
}
