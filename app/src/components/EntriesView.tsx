import { useState } from 'react'
import { needsReview, recentEntries } from '../lib/queries'
import { getCategories } from '../lib/settings'
import type { StoredEntry } from '../lib/types'
import { EditSheet } from './EditSheet'
import { EntryForm } from './EntryForm'
import { EntryList } from './EntryList'
import { ReviewList } from './ReviewList'
import { useCachedLiveQuery } from './useCachedLiveQuery'

const PAGE = 50

export function EntriesView({ today, autoFocus }: { today: string; autoFocus: boolean }) {
  const [limit, setLimit] = useState(PAGE)
  const [editing, setEditing] = useState<StoredEntry | null>(null)
  const recent = useCachedLiveQuery(`entries:${limit}`, () => recentEntries(limit), [limit])
  const review = useCachedLiveQuery('review', needsReview)
  const categories = useCachedLiveQuery('categories', getCategories) ?? []

  return (
    <>
      <EntryForm today={today} autoFocus={autoFocus} />
      <div className="plate">
        <ReviewList entries={review ?? []} categories={categories} today={today} />
        {recent && (
          <EntryList
            recent={recent}
            today={today}
            onOpen={setEditing}
            onMore={() => setLimit(limit + PAGE)}
          />
        )}
      </div>
      {editing && (
        <EditSheet
          key={editing.id}
          entry={editing}
          categories={categories}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  )
}
