import { useLiveQuery } from 'dexie-react-hooks'
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { localToday } from '../lib/dates'
import { addEntry } from '../lib/entries'
import { parseEntry } from '../lib/parseEntry'
import { getSettings, saveSettings } from '../lib/settings'
import { requestSync } from '../lib/sync'
import type { PaymentMethod } from '../lib/types'
import { toFormError, type FormError } from './errors'
import { FieldError } from './FieldError'
import { formatAmount, formatDay } from './format'
import { PaymentChips } from './PaymentChips'

export function EntryForm({ today, autoFocus }: { today: string; autoFocus: boolean }) {
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<PaymentMethod | null>(null)
  // A chosen date lasts for the day it was chosen on; after that the field is "today" again.
  const [chosen, setChosen] = useState<{ date: string; on: string } | null>(null)
  const [error, setError] = useState<FormError | null>(null)
  const [missing, setMissing] = useState(false)
  const [added, setAdded] = useState('')
  const busy = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const settings = useLiveQuery(getSettings)

  const payment = picked ?? settings?.lastPaymentMethod ?? null
  const date = chosen?.on === today ? chosen.date : today
  const parsed = parseEntry(text)

  function keepImeEnter(event: KeyboardEvent<HTMLInputElement>) {
    // Enter that only accepts an input method composition must not submit the form.
    if (event.key === 'Enter' && (event.nativeEvent.isComposing || event.keyCode === 229)) {
      event.preventDefault()
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy.current) return
    if (!parsed) {
      setMissing(true)
      input.current?.focus()
      return
    }
    busy.current = true
    setError(null)
    setAdded('')
    const now = localToday()
    try {
      await addEntry({
        ...parsed,
        payment_method: payment,
        occurred_on: chosen?.on === now ? chosen.date : now,
      })
      // Render the empty box before another submit is accepted.
      flushSync(() => {
        setText((current) => (current === text ? '' : current))
        setPicked(payment)
        setChosen(null)
        setMissing(false)
        setAdded(`Added ${parsed.item}, ${formatAmount(parsed.amount)}`)
      })
      input.current?.focus()
      requestSync()
      await saveSettings({ lastPaymentMethod: payment })
    } catch (failure) {
      setError(toFormError(failure))
    } finally {
      busy.current = false
    }
  }

  return (
    <form className="lid entry-form" onSubmit={submit} noValidate>
      <label htmlFor="entry-text" className="hero-label">
        What did you buy?
      </label>
      <div className="entry-box">
        <input
          id="entry-text"
          ref={input}
          type="text"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setMissing(false)
            setError(null)
            setAdded('')
          }}
          onKeyDown={keepImeEnter}
          autoFocus={autoFocus}
          enterKeyHint="done"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          aria-describedby="entry-preview"
          aria-invalid={missing || error?.field === 'item'}
        />
        <button
          type="submit"
          className="primary"
          // Keeps the keyboard open when tapping Add.
          onMouseDown={(e) => e.preventDefault()}
        >
          Add
        </button>
        <PaymentChips value={payment} onChange={setPicked} />
        {/* The native field lies invisibly on top, so a tap still opens the phone's date picker. */}
        <div className="date-field">
          <span aria-hidden="true">{formatDay(date, today)}</span>
          <input
            type="date"
            aria-label="Date"
            value={date}
            onChange={(e) =>
              setChosen(e.target.value ? { date: e.target.value, on: localToday() } : null)
            }
          />
        </div>
      </div>
      <p id="entry-preview" className={missing ? 'preview missing' : 'preview'}>
        {parsed ? (
          <>
            <span className="preview-item">{parsed.item}</span>
            <span className="num">{formatAmount(parsed.amount)}</span>
          </>
        ) : text.trim() ? (
          'No amount found. End with the price, like chicken bento 90.'
        ) : added && !missing ? (
          added
        ) : (
          'Type an item and a price, like chicken bento 90.'
        )}
      </p>
      <p className="sr-only" role="status">
        {added || (missing ? 'No amount found. Type an item and a price.' : '')}
      </p>
      <FieldError error={error} field="item" />
      <FieldError error={error} field="amount" />
      <FieldError error={error} field={null} />
      <FieldError error={error} field="payment_method" />
      <FieldError error={error} field="occurred_on" />
    </form>
  )
}
