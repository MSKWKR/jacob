import { useLiveQuery } from 'dexie-react-hooks'
import { useState } from 'react'
import { monthOf } from '../lib/dates'
import { entriesForMonth, recentEntries } from '../lib/queries'
import { summarize } from '../lib/summarize'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatMonth, formatShare, shiftMonth } from './format'
import { Lunchbox } from './Lunchbox'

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
  const newest = useLiveQuery(() => recentEntries(1))?.entries[0]
  const latest = newest && monthOf(newest.occurred_on) > current ? newest.occurred_on : today
  const data = useLiveQuery(async () => {
    const entries = await entriesForMonth(month)
    return {
      summary: summarize(entries, month),
      review: entries.filter((e) => e.status === 'needs_review').length,
    }
  }, [month])
  // While a new month loads, the query still holds the previous one.
  const summary = data?.summary.month === month ? data.summary : null

  const go = (by: number) => {
    const next = shiftMonth(month, by)
    setChosen(next === current ? null : next)
  }

  return (
    <>
      <div className="lid">
        <div className="months">
          <button type="button" aria-label="Previous month" onClick={() => go(-1)}>
            <Chevron path="M14.5 5.5L8 12l6.5 6.5" />
          </button>
          <h2 aria-live="polite">{formatMonth(month)}</h2>
          <button
            type="button"
            aria-label="Next month"
            disabled={month >= monthOf(latest)}
            onClick={() => go(1)}
          >
            <Chevron path="M9.5 5.5L16 12l-6.5 6.5" />
          </button>
        </div>
        {summary && summary.count > 0 && (
          <p className="total">
            <span>
              Total, {summary.count} {summary.count === 1 ? 'entry' : 'entries'}
            </span>
            <span className="num">{formatAmount(summary.total)}</span>
          </p>
        )}
        {/* Keeps the previous month's box while the next loads, so its compartments can move. */}
        <Lunchbox summary={data?.summary} />
      </div>
      <div className="plate">
        {summary && summary.count === 0 && (
          <p className="empty">
            No entries in {formatMonth(month)}. On the Entries tab, type{' '}
            <strong>chicken bento 90</strong> to add one.
          </p>
        )}
        {summary && summary.count > 0 && (
          <>
            {data!.review > 0 && (
              <p className="flag">
                {data!.review === 1
                  ? '1 entry needs review, so its category is only a suggestion.'
                  : `${data!.review} entries need review, so their categories are only suggestions.`}
              </p>
            )}
            <ul className="totals">
              {summary.by_category.map((group) => (
                <li key={group.category ?? ''}>
                  <CategoryTile category={group.category} />
                  <span className="item">{group.category ?? 'Uncategorized'}</span>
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
