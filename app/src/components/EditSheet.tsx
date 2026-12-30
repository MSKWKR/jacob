import { t } from '../lib/locale'
import { useRef, useState, type FormEvent } from 'react'
import { deleteEntry, updateEntry, type EntryPatch } from '../lib/entries'
import { toAmount } from '../lib/parseEntry'
import { requestSync } from '../lib/sync'
import type { StoredEntry } from '../lib/types'
import { CategorySelect } from './CategorySelect'
import { toFormError, type FormError } from './errors'
import { keepImeEnter } from './keepImeEnter'
import { FieldError } from './FieldError'
import { PaymentChips } from './PaymentChips'
import { useSheet } from './useSheet'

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
  const { dialogProps, heading, requestClose } = useSheet(onClose)
  const [error, setError] = useState<FormError | null>(null)
  const busy = useRef(false)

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
      {...dialogProps}
      className="sheet edit-sheet"
      aria-labelledby="sheet-title"
    >
      <form onKeyDown={keepImeEnter} onSubmit={save} noValidate>
        <h2 id="sheet-title" ref={heading} tabIndex={-1}>
          {t('Edit entry', '編輯支出')}
        </h2>
        <label className="field">
          <span>{t('Item', '品項')}</span>
          <input
            type="text"
            value={item}
            onChange={(e) => setItem(e.target.value)}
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
          <button type="button" onClick={() => requestClose()}>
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
