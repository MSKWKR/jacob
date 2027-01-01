import { Icon } from './Icon'
import { t } from '../lib/locale'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { localToday } from '../lib/dates'
import { addEntry } from '../lib/entries'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import { parseEntry } from '../lib/parseEntry'
import { identifyPhoto, shrinkPhoto, type PhotoState } from '../lib/photo'
import { getLastPaymentMethod } from '../lib/settings'
import { requestSync } from '../lib/sync'
import type { PaymentMethod, StoredEntry } from '../lib/types'
import { toFormError, type FormError } from './errors'
import { keepImeEnter } from './keepImeEnter'
import { FieldError } from './FieldError'
import { formatAmount, formatDay } from './format'
import { PaymentChips } from './PaymentChips'
import { PhotoSheet } from './PhotoSheet'
import { useCachedLiveQuery } from './useCachedLiveQuery'
import { VoiceInput } from './VoiceInput'

const demo = import.meta.env.MODE === 'demo'

export function EntryForm({ today, autoFocus, onAdded }: {
  today: string
  autoFocus: boolean
  onAdded: (id: string) => void
}) {
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<PaymentMethod | null>(null)
  // A chosen date lasts for the day it was chosen on; after that the field is "today" again.
  const [chosen, setChosen] = useState<{ date: string; on: string } | null>(null)
  const [error, setError] = useState<FormError | null>(null)
  const [missing, setMissing] = useState(false)
  const [added, setAdded] = useState('')
  const [saving, setSaving] = useState(false)
  const [photo, setPhoto] = useState<{ turn: number; state: PhotoState } | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const busy = useRef(false)
  const currentText = useRef('')
  const photoTurn = useRef(0)
  const photoAbort = useRef<AbortController | null>(null)
  const previewRef = useRef<string | null>(null)
  const camera = useRef<HTMLInputElement>(null)
  const form = useRef<HTMLFormElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const preview = useRef<HTMLParagraphElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const lastPaymentMethod = useCachedLiveQuery('lastPaymentMethod', getLastPaymentMethod)

  function dropPreview() {
    if (previewRef.current) {
      URL.revokeObjectURL(previewRef.current)
      previewRef.current = null
    }
    setPreviewUrl(null)
  }

  function closePhoto() {
    photoTurn.current++
    photoAbort.current?.abort()
    photoAbort.current = null
    dropPreview()
    setPhoto(null)
  }

  useEffect(
    () => () => {
      photoTurn.current++
      photoAbort.current?.abort()
      if (previewRef.current) {
        URL.revokeObjectURL(previewRef.current)
        previewRef.current = null
      }
    },
    [],
  )

  async function handlePhoto(file: File) {
    const turn = ++photoTurn.current
    photoAbort.current?.abort()
    const controller = new AbortController()
    photoAbort.current = controller
    dropPreview()
    setPhoto({ turn, state: { status: 'looking' } })
    setMissing(false)
    setError(null)
    setAdded('')
    try {
      const jpeg = await shrinkPhoto(file)
      if (photoTurn.current !== turn) return
      const url = URL.createObjectURL(jpeg)
      previewRef.current = url
      setPreviewUrl(url)
      const result = await identifyPhoto(jpeg, controller.signal)
      if (photoTurn.current !== turn) return
      setPhoto({ turn, state: result })
    } catch {
      if (photoTurn.current !== turn) return
      setPhoto({ turn, state: { status: 'broken' } })
    } finally {
      if (photoAbort.current === controller) photoAbort.current = null
    }
  }

  const { contextSafe } = useGSAP({ scope: form })

  useGSAP(
    () => {
      if (!added || !preview.current || prefersReducedMotion()) return
      gsap.fromTo(
        preview.current,
        { y: 4, opacity: 0.3 },
        {
          y: 0,
          opacity: 1,
          duration: 0.2,
          ease: MOTION.easeOut,
          overwrite: 'auto',
          clearProps: 'transform,opacity',
        },
      )
    },
    { scope: form, dependencies: [added] },
  )

  const payment = picked ?? lastPaymentMethod ?? (demo ? 'cash' : null)
  const date = chosen?.on === today ? chosen.date : today
  const parsed = parseEntry(text)
  const savingLabel = t('Saving…', '儲存中…')

  function fillDraft(value: string) {
    currentText.current = value
    setText(value)
    setMissing(false)
    setError(null)
    setAdded('')
  }

  function showAdded(entry: StoredEntry) {
    setPicked(entry.payment_method)
    setChosen(null)
    setMissing(false)
    setAdded(t(`Added ${entry.item}, ${formatAmount(entry.amount)}`, `已新增 ${entry.item}，${formatAmount(entry.amount)}`))
    onAdded(entry.id)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy.current) return
    if (!parsed) {
      setMissing(true)
      contextSafe(() => {
        if (!box.current || prefersReducedMotion()) return
        gsap.killTweensOf(box.current)
        gsap.fromTo(
          box.current,
          { x: 0 },
          {
            keyframes: [
              { x: -5, duration: 0.055 },
              { x: 5, duration: 0.06 },
              { x: -3, duration: 0.055 },
              { x: 0, duration: 0.06 },
            ],
            ease: MOTION.easeOut,
            clearProps: 'x',
          },
        )
      })()
      input.current?.focus()
      return
    }
    busy.current = true
    setSaving(true)
    // End touch keyboard composition before clearing the draft and revealing the row.
    const touch = window.matchMedia('(pointer: coarse)').matches
    if (touch) input.current?.blur()
    setError(null)
    setAdded('')
    const now = localToday()
    try {
      const created = await addEntry({
        ...parsed,
        payment_method: payment,
        occurred_on: chosen?.on === now ? chosen.date : now,
      })
      // Render the empty box before another submit is accepted.
      flushSync(() => {
        currentText.current = ''
        setText('')
        showAdded(created)
      })
      if (!touch) input.current?.focus({ preventScroll: true })
      requestSync()
    } catch (failure) {
      setError(toFormError(failure))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  return (
    <>
      <form ref={form} className="lid entry-form" onKeyDown={keepImeEnter} onSubmit={submit} noValidate>
      <label htmlFor="entry-text" className="hero-label">
        {t('New entry', '新增支出')}
      </label>
      <div ref={box} className="entry-box">
        <input
          id="entry-text"
          placeholder={t('e.g. Chicken bento 120', '例如：雞腿便當 120')}
          ref={input}
          type="text"
          value={text}
          readOnly={saving}
          onChange={(e) => {
            if (!busy.current) fillDraft(e.target.value)
          }}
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
          disabled={saving || Boolean(added && !text)}
          aria-busy={saving}
        >
          {saving ? savingLabel : <><Icon name="plus" />{t('Add entry', '新增')}</>}
        </button>
        <PaymentChips value={payment} onChange={setPicked} disabled={saving} />
        {/* The native field lies invisibly on top, so a tap still opens the phone's date picker. */}
        <div className="date-field">
          <Icon name="calendar" />
          <span aria-hidden="true">{formatDay(date, today)}</span>
          <Icon name="down" />
          <input
            type="date"
            disabled={saving}
            aria-label={t('Date', '日期')}
            value={date}
            onChange={(e) =>
              setChosen(e.target.value ? { date: e.target.value, on: localToday() } : null)
            }
          />
        </div>
      </div>
      <p ref={preview} id="entry-preview" className={missing ? 'preview missing' : 'preview'}>
        {parsed ? (
          <>
            <span className="preview-item">{parsed.item}</span>
            <span className="num">{formatAmount(parsed.amount)}</span>
          </>
        ) : text.trim() ? (
          t('End with a price, like bento 90.', '請在最後輸入金額，例如「便當 90」。')
        ) : added && !missing ? (
          <span className="added-confirmation"><Icon name="check" />{added}</span>
        ) : null}
      </p>
      <VoiceInput
        leading={
          <button type="button" disabled={saving} title={t('Photo', '拍照')} onClick={() => camera.current?.click()}>
            <Icon name="camera" /><span className="sr-only">{t('Photo', '拍照')}</span>
          </button>
        }
        onDraft={(value) => {
          if (busy.current || currentText.current !== text) return false
          fillDraft(value)
          return true
        }}
        onType={() => input.current?.focus()}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        aria-label={t('Take photo', '拍攝照片')}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) void handlePhoto(file)
        }}
      />
      <p className="sr-only" role="status">
        {saving ? savingLabel : added || (missing ? t('No amount found. Type an item and a price.', '請輸入品項和金額。') : '')}
      </p>
      <FieldError error={error} field="item" />
      <FieldError error={error} field="amount" />
      <FieldError error={error} field={null} />
      <FieldError error={error} field="payment_method" />
      <FieldError error={error} field="occurred_on" />
      </form>
      {photo && (
        <PhotoSheet
          turn={photo.turn}
          photo={photo.state}
          previewUrl={previewUrl}
          initialPayment={payment}
          initialDate={date}
          onRetake={() => camera.current?.click()}
          onSaved={showAdded}
          onClose={closePhoto}
        />
      )}
    </>
  )
}
