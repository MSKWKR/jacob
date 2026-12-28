import { Icon } from './Icon'
import { useRef } from 'react'
import { categoryLabel, t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import type { RecentEntries } from '../lib/queries'
import type { StoredEntry } from '../lib/types'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatDay, PAYMENT_LABELS } from './format'

function EntryRow({ entry, onOpen }: { entry: StoredEntry; onOpen: (e: StoredEntry) => void }) {
  return (
    <li data-entry-id={entry.id}>
      <button type="button" className="entry-row" onClick={() => onOpen(entry)}>
        <CategoryTile category={entry.status === 'pending' ? null : entry.category} />
        <span className="item">{entry.item}</span>
        <span className="num">NT${formatAmount(entry.amount)}</span>
        <span className="meta">
          {entry.status === 'pending'
            ? t('Pending category', '待分類')
            : entry.category === null
              ? t('Choose category', '請選擇類別')
              : categoryLabel(entry.category)}
        </span>
        <span className="meta paid">
          {entry.payment_method && <Icon name={entry.payment_method} />}
          {entry.payment_method && PAYMENT_LABELS[entry.payment_method]}
        </span>
        <Icon name="next" />
      </button>
    </li>
  )
}

export function EntryList({
  recent,
  today,
  onOpen,
  onMore,
}: {
  recent: RecentEntries
  today: string
  onOpen: (entry: StoredEntry) => void
  onMore: () => void
}) {
  const section = useRef<HTMLElement>(null)
  const seen = useRef<Set<string> | null>(null)
  const idsKey = recent.entries.map((e) => e.id).join(',')

  useGSAP(
    () => {
      const currentIds = recent.entries.map((e) => e.id)
      if (seen.current === null) {
        seen.current = new Set(currentIds)
        return
      }
      const added = currentIds.filter((id) => !seen.current!.has(id))
      seen.current = new Set(currentIds)
      // Animate only brand-new entries inserted during this session (not bulk pagination).
      if (added.length === 0 || added.length > 3 || prefersReducedMotion() || !section.current) {
        return
      }
      const targets = added
        .map((id) => section.current!.querySelector<HTMLElement>(`li[data-entry-id="${CSS.escape(id)}"]`))
        .filter((el): el is HTMLElement => el !== null)
      if (targets.length === 0) return
      gsap.fromTo(
        targets,
        { opacity: 0 },
        {
          opacity: 1,
          duration: 0.18,
          ease: MOTION.easeOut,
          overwrite: 'auto',
          clearProps: 'opacity',
        },
      )
    },
    { scope: section, dependencies: [idsKey] },
  )

  if (recent.entries.length === 0) {
    return (
      <p className="empty">
        {t('Nothing here yet. Type', '還沒有任何支出。在上方輸入')} <strong>{t('chicken bento 90', '雞腿便當 90')}</strong> {t('in the box above and press Add entry.', '後按「新增」。')}
      </p>
    )
  }
  const days = new Map<string, StoredEntry[]>()
  for (const entry of recent.entries) {
    const day = days.get(entry.occurred_on)
    if (day) day.push(entry)
    else days.set(entry.occurred_on, [entry])
  }
  return (
    <section ref={section} aria-label={t('Recent entries', '近期支出')}>
      {[...days].map(([date, entries]) => (
        <div key={date} className="day">
          <h2 className="day-head">
            <span>{formatDay(date, today)}</span>
            <span className="num">NT${formatAmount(recent.dayTotals[date])}</span>
          </h2>
          <ul>
            {entries.map((entry) => (
              <EntryRow key={entry.id} entry={entry} onOpen={onOpen} />
            ))}
          </ul>
        </div>
      ))}
      {recent.hasMore && (
        <button type="button" className="more" onClick={onMore}>
          {t('Show more', '顯示更多')}
        </button>
      )}
    </section>
  )
}
