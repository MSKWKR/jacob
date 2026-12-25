import { categoryLabel, t } from '../lib/locale'
import { useState } from 'react'
import { setCategory } from '../lib/entries'
import { requestSync } from '../lib/sync'
import type { StoredEntry } from '../lib/types'
import { CategorySelect } from './CategorySelect'
import { CategoryTile } from './CategoryTile'
import { toFormError } from './errors'
import { formatAmount, formatDay } from './format'

function ReviewRow({
  entry,
  categories,
  today,
}: {
  entry: StoredEntry
  categories: string[]
  today: string
}) {
  const [picked, setPicked] = useState<string | null>(null)
  const [error, setError] = useState('')
  const value = picked ?? entry.category ?? ''

  async function confirm() {
    setError('')
    try {
      await setCategory(entry.id, value)
      requestSync()
    } catch (failure) {
      setError(toFormError(failure).message)
    }
  }

  return (
    <li className="review-row">
      <div className="entry-row">
        <CategoryTile category={value || null} />
        <span className="item">{entry.item}</span>
        <span className="num">{formatAmount(entry.amount)}</span>
        <span className="meta">{formatDay(entry.occurred_on, today)}</span>
      </div>
      <div className="review-actions">
        <CategorySelect
          aria-label={t(`Category for ${entry.item}`, `${entry.item}的類別`)}
          categories={categories}
          current={entry.category}
          value={value}
          onPick={setPicked}
        />
        <button
          type="button"
          className="primary"
          disabled={!value}
          aria-label={t(`Confirm ${value} for ${entry.item}`, `確認將${entry.item}歸類為${categoryLabel(value)}`)}
          onClick={confirm}
        >
          {t('Confirm', '確認')}
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
}

export function ReviewList({
  entries,
  categories,
  today,
}: {
  entries: StoredEntry[]
  categories: string[]
  today: string
}) {
  if (entries.length === 0) return null
  return (
    <section className="review" aria-labelledby="review-heading">
      <h2 id="review-heading">{t('Needs review', '待確認')}</h2>
      <ul>
        {entries.map((entry) => (
          <ReviewRow key={entry.id} entry={entry} categories={categories} today={today} />
        ))}
      </ul>
    </section>
  )
}
