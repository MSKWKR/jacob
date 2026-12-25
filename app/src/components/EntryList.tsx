import type { RecentEntries } from '../lib/queries'
import type { StoredEntry } from '../lib/types'
import { CategoryTile } from './CategoryTile'
import { formatAmount, formatDay, PAYMENT_LABELS } from './format'

function EntryRow({ entry, onOpen }: { entry: StoredEntry; onOpen: (e: StoredEntry) => void }) {
  return (
    <li>
      <button type="button" className="entry-row" onClick={() => onOpen(entry)}>
        <CategoryTile category={entry.status === 'pending' ? null : entry.category} />
        <span className="item">{entry.item}</span>
        <span className="num">{formatAmount(entry.amount)}</span>
        <span className="meta">
          {entry.status === 'pending' ? 'Pending category' : entry.category}
          {entry.status === 'needs_review' && <span className="flag"> Needs review</span>}
        </span>
        <span className="meta paid">
          {entry.payment_method && PAYMENT_LABELS[entry.payment_method]}
        </span>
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
  if (recent.entries.length === 0) {
    return (
      <p className="empty">
        Nothing here yet. Type <strong>chicken bento 90</strong> in the box above and press Add.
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
    <section aria-label="Recent entries">
      {[...days].map(([date, entries]) => (
        <div key={date} className="day">
          <h2 className="day-head">
            <span>{formatDay(date, today)}</span>
            <span className="num">{formatAmount(recent.dayTotals[date])}</span>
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
          Show more
        </button>
      )}
    </section>
  )
}
