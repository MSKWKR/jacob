import { t } from '../lib/locale'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { deleteEntry, updateEntry, type EntryPatch } from '../lib/entries'
import { prefersReducedMotion } from '../lib/motion'
import { requestSync } from '../lib/sync'
import type { StoredEntry } from '../lib/types'
import { CategorySelect } from './CategorySelect'
import { toFormError, type FormError } from './errors'
import { FieldError } from './FieldError'
import { PaymentChips } from './PaymentChips'

const AMOUNT = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$|^\.\d+$/

function toAmount(text: string): number {
  const folded = text.normalize('NFKC').trim()
  return AMOUNT.test(folded) ? Number(folded.replaceAll(',', '')) : NaN
}

export function EditSheet({
  entry,
  categories,
  onClose,
}: {
  entry: StoredEntry
  categories: string[]
  onClose: () => void
}) {
  // The entry as it was when the sheet opened: only fields changed here are written back.
  const [item, setItem] = useState(entry.item)
  const [amount, setAmount] = useState(String(entry.amount))
  const [date, setDate] = useState(entry.occurred_on)
  const [payment, setPayment] = useState(entry.payment_method)
  const [category, setCategory] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [closing, setClosing] = useState(false)
  const [error, setError] = useState<FormError | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const busy = useRef(false)
  const closeTimer = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

  function requestClose() {
    if (closing) return
    if (prefersReducedMotion()) {
      dialog.current?.close()
      return
    }
    setClosing(true)
    closeTimer.current = window.setTimeout(() => {
      closeTimer.current = null
      dialog.current?.close()
    }, 170)
  }

  useLayoutEffect(() => {
    const element = dialog.current!
    const root = document.documentElement
    const { scrollX, scrollY } = window
    element.showModal()
    // iOS Safari can scroll through overflow: hidden when its toolbars are collapsed.
    root.style.setProperty('--edit-scroll-top', `${-scrollY}px`)
    root.classList.add('edit-sheet-open')
    // Focusing a field instead would open the keyboard before anything is chosen.
    heading.current?.focus({ preventScroll: true })
    // The on-screen keyboard shrinks only the visual viewport; keep the sheet inside it.
    const viewport = window.visualViewport
    const fit = () => element.style.setProperty('--visible', `${viewport?.height}px`)
    if (viewport) fit()
    viewport?.addEventListener('resize', fit)
    return () => {
      viewport?.removeEventListener('resize', fit)
      element.close()
      root.classList.remove('edit-sheet-open')
      root.style.removeProperty('--edit-scroll-top')
      window.scrollTo(scrollX, scrollY)
    }
  }, [])

  async function run(action: () => Promise<unknown>) {
    if (busy.current) return
    busy.current = true
    setError(null)
    try {
      await action()
      requestClose()
    } catch (failure) {
      setError(toFormError(failure))
    } finally {
      busy.current = false
    }
  }

  function save(event: FormEvent) {
    event.preventDefault()
    const patch: EntryPatch = {}
    if (item !== entry.item) patch.item = item
    if (amount !== String(entry.amount)) patch.amount = toAmount(amount)
    if (date !== entry.occurred_on) patch.occurred_on = date
    if (payment !== entry.payment_method) patch.payment_method = payment
    if (category !== null) patch.category = category
    void run(async () => {
      if (Object.keys(patch).length === 0) return
      await updateEntry(entry.id, patch)
      requestSync()
    })
  }

  const remove = () =>
    void run(async () => {
      await deleteEntry(entry.id)
      requestSync()
    })

  return (
    <dialog
      ref={dialog}
      className="sheet edit-sheet"
      data-closing={closing ? 'true' : undefined}
      aria-labelledby="sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) requestClose()
      }}
      // The close event is queued; ignore one left over from a close that was followed by a reopen.
      onClose={() => {
        if (!dialog.current?.open) onClose()
      }}
    >
      <form onSubmit={save} noValidate>
        <h2 id="sheet-title" ref={heading} tabIndex={-1}>
          {t('Edit entry', '編輯支出')}
        </h2>
        <label className="field">
          <span>{t('Item', '品項')}</span>
          <input
            type="text"
            value={item}
            onChange={(e) => setItem(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) {
                e.preventDefault()
              }
            }}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
          />
        </label>
        <FieldError error={error} field="item" />
        <label className="field">
          <span>{t('Amount', '金額')}</span>
          <input
            type="text"
            inputMode="decimal"
            className="num"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            autoComplete="off"
          />
        </label>
        <FieldError error={error} field="amount" />
        <label className="field">
          <span>{t('Category', '類別')}</span>
          <CategorySelect
            categories={categories}
            current={entry.category}
            value={category ?? entry.category ?? ''}
            onPick={setCategory}
          />
        </label>
        <FieldError error={error} field="category" />
        <PaymentChips value={payment} onChange={setPayment} />
        <FieldError error={error} field="payment_method" />
        <label className="field">
          <span>{t('Date', '日期')}</span>
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <FieldError error={error} field="occurred_on" />
        <FieldError error={error} field={null} />
        <div className="actions">
          <button type="submit" className="primary">
            {t('Save', '儲存')}
          </button>
          <button type="button" onClick={requestClose}>
            {t('Cancel', '取消')}
          </button>
        </div>
        <div className="delete">
          {confirming ? (
            <div className="confirm-reveal">
              <p role="status">{t('Delete this entry?', '要刪除這筆支出嗎？')}</p>
              <div className="actions">
                <button type="button" className="danger" onClick={remove}>
                  {t('Yes, delete', '刪除')}
                </button>
                <button type="button" autoFocus onClick={() => setConfirming(false)}>
                  {t('Keep', '保留')}
                </button>
              </div>
            </div>
          ) : (
            <button type="button" className="quiet" onClick={() => setConfirming(true)}>
              {t('Delete', '刪除')}
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
