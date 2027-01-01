import { Icon } from './Icon'
import { useRef, useState } from 'react'
import { categoryLabel, t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import type { RecentEntries } from '../lib/queries'
import type { StoredEntry } from '../lib/types'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatDay, PAYMENT_LABELS } from './format'

function EntryRow({ entry, added, onOpen }: {
  entry: StoredEntry
  added: boolean
  onOpen: (e: StoredEntry) => void
}) {
  const [pressed, setPressed] = useState(false)
  return (
    <li data-entry-id={entry.id} data-added={added || undefined} data-pressed={pressed || undefined}>
      <button
        type="button"
        className="entry-row"
        onPointerDown={(event) => {
          if (event.isPrimary && event.pointerType === 'touch') setPressed(true)
        }}
        onPointerUp={() => setPressed(false)}
        onPointerCancel={() => setPressed(false)}
        onClick={() => onOpen(entry)}
      >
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
        {added && <Icon name="check" />}
      </button>
    </li>
  )
}

export function EntryList({
  recent,
  addedId,
  today,
  onOpen,
  onMore,
}: {
  recent: RecentEntries
  addedId: string | null
  today: string
  onOpen: (entry: StoredEntry) => void
  onMore: () => void
}) {
  const section = useRef<HTMLElement>(null)

  useGSAP(
    () => {
      const row = section.current?.querySelector<HTMLElement>('li[data-added]')
      if (!row) return
      const reduced = prefersReducedMotion()
      // Native centering stops at the scroll boundary when there are too few rows.
      row.scrollIntoView({ block: 'center', behavior: reduced ? 'instant' : 'smooth' })
      if (reduced) return

      // Start the hop when the row comes into view, even for a backdated entry.
      const hop = gsap.timeline({ paused: true })
        .to(row, { y: -6, duration: 0.12, ease: MOTION.easeOut })
        .to(row, { y: 0, duration: 0.16, ease: MOTION.easeInOut, clearProps: 'transform' })
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.intersectionRatio < 0.9) return
        observer.disconnect()
        hop.play()
      }, { threshold: 0.9 })
      observer.observe(row)
      return () => observer.disconnect()
    },
    { scope: section, dependencies: [addedId], revertOnUpdate: true },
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
              <EntryRow key={entry.id} entry={entry} added={entry.id === addedId} onOpen={onOpen} />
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
