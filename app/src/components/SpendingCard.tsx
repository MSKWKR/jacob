import { dayOfMonth, daysInMonth, monthOf, previousMonth, previousMonthCutoff } from '../lib/dates'
import { t } from '../lib/locale'
import { spendingOverview } from '../lib/queries'
import { dailyAverage, formatAmount, formatMonthDelta, formatMonthShort } from './format'
import { Icon } from './Icon'
import { useCachedLiveQuery } from './useCachedLiveQuery'

export function SpendingCard({ total, today, onSummary }: {
  total: number
  today: string
  onSummary: () => void
}) {
  const overview = useCachedLiveQuery(
    `overview:${today}`,
    () => spendingOverview(today),
    [today],
  )
  const amount = formatAmount(total)
  const todayTotal = overview?.todayTotal ?? 0
  const prevTotal = overview?.prevPeriodTotal ?? 0
  const average = dailyAverage(total, dayOfMonth(today))

  const prevMonth = previousMonth(monthOf(today))
  const prevName = formatMonthShort(prevMonth)
  const prevCutoffDay = dayOfMonth(previousMonthCutoff(today))
  const isFullPrev = prevCutoffDay === daysInMonth(prevMonth)
  const delta = formatMonthDelta(total, prevTotal, prevName)

  const deltaAria = delta?.ariaLabel ?? (
    prevTotal <= 0
      ? t(`No spending recorded in ${prevName}`, `${prevName}同期沒有支出`)
      : t('No spending yet this month', '本月尚無支出')
  )
  const deltaTitle = prevTotal > 0
    ? (isFullPrev
      ? t(`Compared with ${prevName} (NT$${formatAmount(prevTotal)})`, `與${prevName}（NT$${formatAmount(prevTotal)}）相比`)
      : t(`Compared with ${prevName} 1–${prevCutoffDay} (NT$${formatAmount(prevTotal)})`, `與${prevName} 1–${prevCutoffDay} 日（NT$${formatAmount(prevTotal)}）相比`))
    : t(`No entries in ${prevName}`, `${prevName}同期沒有支出`)

  return (
    <section className="spending-card">
      <div className="spending-hero">
        <div className="spending-head">
          <h2>{t('Spent this month', '本月支出')}</h2>
          <button type="button" onClick={onSummary}>
            {t('View summary', '查看統計')} <Icon name="arrow" />
          </button>
        </div>
        <p className="spent" data-long={amount.length > 8}>
          <span>NT$</span>{amount}
        </p>
      </div>
      <dl className="spending-stats">
        <div>
          <dt>{t('Today', '今天')}</dt>
          <dd className="num">NT${formatAmount(todayTotal)}</dd>
        </div>
        <div>
          <dt>{t('Daily avg', '日均')}</dt>
          <dd className="num">NT${formatAmount(average)}</dd>
        </div>
        <div title={deltaTitle}>
          <dt>{prevName}</dt>
          <dd className="num spending-delta" data-direction={delta?.direction} aria-label={deltaAria}>
            {delta ? (
              <>
                {delta.direction === 'up' && <Icon name="trendUp" />}
                {delta.direction === 'down' && <Icon name="trendDown" />}
                <span>{delta.text}</span>
              </>
            ) : '—'}
          </dd>
        </div>
      </dl>
    </section>
  )
}
