import { categoryLabel, t } from '../lib/locale'
import { useState } from 'react'
import { monthOf } from '../lib/dates'
import { entriesForMonth, recentEntries } from '../lib/queries'
import { summarize } from '../lib/summarize'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatMonth, formatShare, shiftMonth } from './format'
import { Lunchbox } from './Lunchbox'
import { useCachedLiveQuery } from './useCachedLiveQuery'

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
  const data = useCachedLiveQuery(
    `summary:${month}`,
    async () => {
      const entries = await entriesForMonth(month)
      return {
        summary: summarize(entries, month),
        review: entries.filter((e) => e.status === 'needs_review').length,
      }
    },
    [month],
  )
  // Dexie keeps the previous result while loading. Swap the date, figures and chart together.
  const summary = data?.summary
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
            <span className="num">{formatAmount(summary.total)}</span>
          </p>
        )}
        <Lunchbox summary={summary} />
      </div>
      <div className="plate">
        {summary && summary.count === 0 && (
          <p className="empty">
            {t(`No entries in ${formatMonth(displayedMonth)}. On the Entries tab, type`, `${formatMonth(displayedMonth)}沒有支出。到「記帳」輸入`)}{' '}
            <strong>{t('chicken bento 90', '雞腿便當 90')}</strong> {t('to add one.', '即可新增。')}
          </p>
        )}
        {summary && summary.count > 0 && (
          <>
            {data!.review > 0 && (
              <p className="flag">
                {data!.review === 1
                  ? t('1 entry needs review, so its category is only a suggestion.', '有 1 筆支出待確認，類別為建議值。')
                  : t(`${data!.review} entries need review, so their categories are only suggestions.`, `有 ${data!.review} 筆支出待確認，類別為建議值。`)}
              </p>
            )}
            <ul className="totals">
              {summary.by_category.map((group) => (
                <li key={group.category ?? ''}>
                  <CategoryTile category={group.category} />
                  <span className="item">{group.category === null ? t('Uncategorized', '未分類') : categoryLabel(group.category)}</span>
                  <span className="share num">{formatShare(group.total / summary.total)}</span>
                  <span className="num">{formatAmount(group.total)}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </>
  )
}
