import { useEffect, useRef, useState, type FormEvent } from 'react'
import { addEntry } from '../lib/entries'
import { t } from '../lib/locale'
import type { PhotoState } from '../lib/photo'
import { toAmount } from '../lib/parseEntry'
import { requestSync } from '../lib/sync'
import type { PaymentMethod, StoredEntry } from '../lib/types'
import { toFormError, type FormError } from './errors'
import { keepImeEnter } from './keepImeEnter'
import { FieldError } from './FieldError'
import { PaymentChips } from './PaymentChips'
import { useSheet } from './useSheet'

const PHOTO_MESSAGES: Record<PhotoState['status'], string> = {
  looking: t('Looking at photo…', '正在辨識照片…'),
  named: t('Enter the amount to add this expense.', '輸入金額即可新增這筆支出。'),
  unsure: t("Couldn't tell what this is. Enter the item and amount below.", '看不出來是什麼，請在下方自行輸入品項和金額。'),
  offline: t("Offline — couldn't identify the photo. You can still enter it below.", '目前離線，無法辨識照片，仍可在下方輸入。'),
  unavailable: t("Photo identification is unavailable right now. You can still enter it below.", '目前無法辨識照片，仍可在下方輸入。'),
  broken: t('Could not open that photo. Try taking another one.', '無法開啟這張照片，請再拍一次。'),
}

export function PhotoSheet({
  turn,
  photo,
  previewUrl,
  initialPayment,
  initialDate,
  onRetake,
  onSaved,
  onClose,
}: {
  turn: number
  photo: PhotoState
  /** Temporary in-memory preview only; revoked as soon as this sheet closes. */
  previewUrl: string | null
  initialPayment: PaymentMethod | null
  initialDate: string
  onRetake: () => void
  onSaved: (entry: StoredEntry) => void
  onClose: () => void
}) {
  const [draftItem, setDraftItem] = useState<{ turn: number; value: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [payment, setPayment] = useState<PaymentMethod | null>(initialPayment)
  const [date, setDate] = useState(initialDate)
  const { dialogProps, heading, requestClose } = useSheet(onClose)
  const [errorState, setErrorState] = useState<{ turn: number; value: FormError } | null>(null)
  const itemInput = useRef<HTMLInputElement>(null)
  const amountInput = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const [saving, setSaving] = useState(false)

  const edited = draftItem?.turn === turn
  const item = edited ? draftItem.value : photo.status === 'named' ? photo.name : ''
  const error = errorState?.turn === turn ? errorState.value : null

  useEffect(() => {
    if (photo.status === 'named' && !edited) {
      amountInput.current?.focus()
    } else if (
      (photo.status === 'unsure' || photo.status === 'offline' || photo.status === 'unavailable') &&
      !edited
    ) {
      itemInput.current?.focus()
    }
  }, [photo.status, turn, edited])

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy.current || photo.status === 'looking' || photo.status === 'broken') return
    busy.current = true
    setSaving(true)
    setErrorState(null)
    try {
      const numericAmount = toAmount(amount)
      const created = await addEntry({
        item,
        amount: numericAmount,
        payment_method: payment,
        occurred_on: date,
      })
      requestSync()
      requestClose(() => {
        onClose()
        onSaved(created)
      })
    } catch (failure) {
      setErrorState({ turn, value: toFormError(failure) })
      busy.current = false
      setSaving(false)
    }
  }

  const looking = photo.status === 'looking'
  const broken = photo.status === 'broken'

  return (
    <dialog
      {...dialogProps}
      onCancel={saving ? (event) => event.preventDefault() : dialogProps.onCancel}
      onClick={saving ? undefined : dialogProps.onClick}
      className="sheet edit-sheet photo-sheet"
      aria-labelledby="photo-sheet-title"
    >
      <form onKeyDown={keepImeEnter} onSubmit={submit} noValidate>
        <h2 id="photo-sheet-title" ref={heading} tabIndex={-1}>
          {t('Add from photo', '拍照記帳')}
        </h2>
        <div className="photo-summary">
          {previewUrl && <img className="photo-thumb" src={previewUrl} alt="" />}
          <div>
            <p className={looking ? 'photo-status looking' : 'photo-status'} role="status">
              {saving ? t('Saving…', '儲存中…') : PHOTO_MESSAGES[photo.status]}
            </p>
            <p className="meta">
              {t(
                'OpenRouter processes photos when enabled. JACOB doesn’t save them.',
                '啟用辨識時，照片會交由 OpenRouter 處理。JACOB 不會儲存照片。',
              )}
            </p>
          </div>
        </div>
        {!broken && (
          <>
            <label className="field">
              <span>{t('Item', '品項')}</span>
              <input
                ref={itemInput}
                type="text"
                value={item}
                disabled={looking || saving}
                onChange={(e) => {
                  setDraftItem({ turn, value: e.target.value })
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
                ref={amountInput}
                type="text"
                inputMode="decimal"
                className="num"
                value={amount}
                disabled={looking || saving}
                onChange={(e) => setAmount(e.target.value)}
                autoComplete="off"
              />
            </label>
            <FieldError error={error} field="amount" />
            <PaymentChips value={payment} onChange={setPayment} disabled={saving} />
            <FieldError error={error} field="payment_method" />
            <label className="field">
              <span>{t('Date', '日期')}</span>
              <input
                type="date"
                value={date}
                disabled={looking || saving}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <FieldError error={error} field="occurred_on" />
            <FieldError error={error} field={null} />
          </>
        )}
        <div className="actions">
          {!broken && (
            <button type="submit" className="primary" disabled={looking || saving} aria-busy={saving}>
              {saving ? t('Saving…', '儲存中…') : t('Add', '新增')}
            </button>
          )}
          {photo.status !== 'offline' && (
            <button type="button" disabled={saving} onClick={onRetake}>
              {t('Retake', '再拍一次')}
            </button>
          )}
          <button type="button" disabled={saving} onClick={() => requestClose()}>
            {t('Cancel', '取消')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
