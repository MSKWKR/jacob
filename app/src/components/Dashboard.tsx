import { monthOf } from '../lib/dates'
import { categoryLabel, locale, t } from '../lib/locale'
import { summaryForMonth } from '../lib/queries'
import type { Summary } from '../lib/types'
import { categoryStyle } from './categoryStyle'
import { EntryForm } from './EntryForm'
import { Icon } from './Icon'
import { Ledger } from './Ledger'
import { formatAmount, formatShare } from './format'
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
  const month = monthOf(today)
  const summary = useCachedLiveQuery(
    `summary:${month}`,
    () => summaryForMonth(month),
    [month],
  )
  const amount = summary && formatAmount(summary.total)
  return (
    <div className="dashboard">
      <section className="spending-card">
        <h2>{t('Spent this month', '本月支出')}</h2>
        <p className="spent" data-long={(amount?.length ?? 0) > 7}>
          <span>NT$</span>{amount ?? '0'}
        </p>
        <button type="button" onClick={onSummary}>
          {t('View summary', '查看統計')} <Icon name="arrow" />
        </button>
      </section>
      <div className="entry-tools">
        <EntryForm today={today} autoFocus={autoFocus} />
        {summary && summary.total > 0 && <Breakdown summary={summary} />}
      </div>
      <Ledger today={today} />
    </div>
  )
}
