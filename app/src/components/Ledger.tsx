import { useEffect, useState } from 'react'
import { categoryLabel, t } from '../lib/locale'
import { normalize } from '../lib/normalize'
import { recentEntries } from '../lib/queries'
import { getCategories } from '../lib/settings'
import type { StoredEntry } from '../lib/types'
import { EditSheet } from './EditSheet'
import { EntryList } from './EntryList'
import { Icon } from './Icon'
import { useCachedLiveQuery } from './useCachedLiveQuery'

const PAGE = 20

export function Ledger({ today, addedId }: { today: string; addedId: string | null }) {
  const [limit, setLimit] = useState(PAGE)
  const [searching, setSearching] = useState(false)
  const [term, setTerm] = useState('')
  const [filter, setFilter] = useState('')
  const [editing, setEditing] = useState<StoredEntry | null>(null)
  const [dismissedId, setDismissedId] = useState<string | null>(null)
  const categories = useCachedLiveQuery('categories', getCategories) ?? []
  const query = normalize(term)
  const active = Boolean(query || filter)
  const recent = useCachedLiveQuery(
    `recent:${limit}:${filter}:${query}`,
    () => recentEntries(limit, (entry) =>
      (!filter || filter === entry.category) && (!query || normalize(entry.item).includes(query))),
    [limit, query, filter],
  )
  const all = t('All categories', '所有類別')
  const search = t('Search entries', '搜尋支出')

  // Start the highlight clock only once the live query contains the saved entry.
  const highlight = addedId !== dismissedId && recent?.entries.some((e) => e.id === addedId)
    ? addedId : null
  useEffect(() => {
    if (!highlight) return
    const timer = window.setTimeout(() => setDismissedId(highlight), 1800)
    return () => window.clearTimeout(timer)
  }, [highlight])

  function changeLimit(next: number) {
    // A filter change or Show more must not replay a previous save.
    setDismissedId(addedId)
    setLimit(next)
  }

  function closeSearch() {
    setTerm('')
    setSearching(false)
    changeLimit(PAGE)
  }

  return (
    <section className="ledger">
      <div className="section-head">
        {searching ? (
          <div className="search">
            <Icon name="search" />
            <input type="search" autoFocus aria-label={search} placeholder={search}
              value={term} onChange={(event) => {
                setTerm(event.target.value)
                changeLimit(PAGE)
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !event.nativeEvent.isComposing) closeSearch()
              }} />
            <button type="button" className="icon-button" onClick={closeSearch}
              aria-label={t('Close search', '關閉搜尋')}><Icon name="close" /></button>
          </div>
        ) : (
          <>
            <h2>{t('Recent entries', '近期支出')}</h2>
            <button type="button" className="icon-button" onClick={() => setSearching(true)}
              aria-label={search} title={search}><Icon name="search" /></button>
          </>
        )}
        <label className="filter">
          <Icon name="filter" />
          <span>{filter ? categoryLabel(filter) : all}</span>
          <Icon name="down" />
          <select aria-label={t('Filter by category', '依類別篩選')} value={filter}
            onChange={(event) => {
              setFilter(event.target.value)
              changeLimit(PAGE)
            }}>
            <option value="">{all}</option>
            {categories.map((name) => <option key={name} value={name}>{categoryLabel(name)}</option>)}
          </select>
        </label>
      </div>
      {recent && (active && !recent.entries.length
        ? <p className="empty">{t('No matching entries.', '沒有符合的支出。')}</p>
        : <EntryList recent={recent} today={today} addedId={highlight}
            onOpen={setEditing} onMore={() => changeLimit(limit + PAGE)} />)}
      {editing && <EditSheet key={editing.id} entry={editing} categories={categories} onClose={() => setEditing(null)} />}
    </section>
  )
}
