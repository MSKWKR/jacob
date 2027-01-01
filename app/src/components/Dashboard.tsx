import { useState } from 'react'
import { monthOf } from '../lib/dates'
import { categoryLabel, locale, t } from '../lib/locale'
import { summaryForMonth } from '../lib/queries'
import type { Summary } from '../lib/types'
import { categoryStyle } from './categoryStyle'
import { EntryForm } from './EntryForm'
import { Ledger } from './Ledger'
import { formatAmount, formatShare } from './format'
import { SpendingCard } from './SpendingCard'
import { useCachedLiveQuery } from './useCachedLiveQuery'

function segments({ by_category, total }: Summary) {
  let start = 0
  return by_category.map(({ category, total: amount }) => {
    const share = 100 * amount / total
    const gap = by_category.length > 1 ? Math.min(0.65, share / 4) : 0
    const arc = { category, start, length: share - gap }
    start += share
    return arc
  })
}

function Breakdown({ summary }: { summary: Summary }) {
  const { month, by_category, count, total } = summary
  const monthName = new Intl.DateTimeFormat(locale, { month: 'long' })
    .format(new Date(`${month}-01T12:00:00`))
  return (
    <section className="breakdown">
      <div className="section-head">
        <h2>{t('By category', '類別支出')}</h2>
        <span>{monthName}</span>
      </div>
      <div className="ring">
        <svg viewBox="0 0 200 200" aria-hidden="true">
          {segments(summary).map(({ category, start, length }) => (
            <circle
              key={category ?? ''}
              data-category={category ?? undefined}
              style={categoryStyle(category)?.colors}
              cx="100" cy="100" r="86" pathLength="100"
              fill="none" stroke="var(--series)" strokeWidth="26" transform="rotate(-90 100 100)"
              strokeDasharray={`${length} 100`} strokeDashoffset={-start} />
          ))}
        </svg>
        <strong>{count}</strong>
        {t(count === 1 ? 'entry' : 'entries', '筆支出')}
      </div>
      <ul>
        {by_category.map(({ category, total: amount }) => (
          <li key={category ?? ''} data-category={category ?? undefined} style={categoryStyle(category)?.colors}>
            <span>{category ? categoryLabel(category) : t('Uncategorized', '未分類')}</span>
            <span className="num">{formatShare(amount / total)}</span>
            <strong className="num">NT${formatAmount(amount)}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function Dashboard({ today, autoFocus = false, onSummary }: {
  today: string
  autoFocus?: boolean
  onSummary: () => void
}) {
  const [addedId, setAddedId] = useState<string | null>(null)
  const month = monthOf(today)
  const summary = useCachedLiveQuery(
    `summary:${month}`,
    () => summaryForMonth(month),
    [month],
  )
  return (
    <div className="dashboard">
      <SpendingCard total={summary?.total ?? 0} today={today} onSummary={onSummary} />
      <div className="entry-tools">
        <EntryForm today={today} autoFocus={autoFocus} onAdded={setAddedId} />
        {summary && summary.total > 0 && <Breakdown summary={summary} />}
      </div>
      <Ledger today={today} addedId={addedId} />
    </div>
  )
}
