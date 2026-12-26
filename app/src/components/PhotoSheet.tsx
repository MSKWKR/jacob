import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { addEntry } from '../lib/entries'
import { t } from '../lib/locale'
import { prefersReducedMotion } from '../lib/motion'
import type { PhotoState } from '../lib/photo'
import { saveSettings } from '../lib/settings'
import { requestSync } from '../lib/sync'
import type { PaymentMethod } from '../lib/types'
import { toFormError, type FormError } from './errors'
import { FieldError } from './FieldError'
import { formatAmount } from './format'
import { PaymentChips } from './PaymentChips'

const AMOUNT = /^(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$|^\.\d+$/

function toAmount(text: string): number {
  const folded = text.normalize('NFKC').trim()
  return AMOUNT.test(folded) ? Number(folded.replaceAll(',', '')) : NaN
}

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
  onSaved: (summary: string, payment: PaymentMethod | null) => void
  onClose: () => void
}) {
  const [draftItem, setDraftItem] = useState<{ turn: number; value: string } | null>(null)
  const [amount, setAmount] = useState('')
  const [payment, setPayment] = useState<PaymentMethod | null>(initialPayment)
  const [date, setDate] = useState(initialDate)
  const [closing, setClosing] = useState(false)
  const [errorState, setErrorState] = useState<{ turn: number; value: FormError } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const itemInput = useRef<HTMLInputElement>(null)
  const amountInput = useRef<HTMLInputElement>(null)
  const busy = useRef(false)
  const closeTimer = useRef<number | null>(null)

  const edited = draftItem?.turn === turn
  const item = edited ? draftItem.value : photo.status === 'named' ? photo.name : ''
  const error = errorState?.turn === turn ? errorState.value : null

  useEffect(
    () => () => {
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current)
    },
    [],
  )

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
    root.style.setProperty('--edit-scroll-top', `${-scrollY}px`)
    root.classList.add('edit-sheet-open')
    heading.current?.focus({ preventScroll: true })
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

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy.current || photo.status === 'looking' || photo.status === 'broken') return
    busy.current = true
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
      await saveSettings({ lastPaymentMethod: payment })
      onSaved(
        t(
          `Added ${created.item}, ${formatAmount(created.amount)}`,
          `已新增 ${created.item}，${formatAmount(created.amount)}`,
        ),
        payment,
      )
      requestClose()
    } catch (failure) {
      setErrorState({ turn, value: toFormError(failure) })
    } finally {
      busy.current = false
    }
  }

  const looking = photo.status === 'looking'
  const broken = photo.status === 'broken'

  return (
    <dialog
      ref={dialog}
      className="sheet edit-sheet photo-sheet"
      data-closing={closing ? 'true' : undefined}
      aria-labelledby="photo-sheet-title"
      onCancel={(event) => {
        event.preventDefault()
        requestClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current) requestClose()
      }}
      onClose={() => {
        if (!dialog.current?.open) onClose()
      }}
    >
      <form onSubmit={submit} noValidate>
        <h2 id="photo-sheet-title" ref={heading} tabIndex={-1}>
          {t('Add from photo', '拍照記帳')}
        </h2>
        <div className="photo-summary">
          {previewUrl && <img className="photo-thumb" src={previewUrl} alt="" />}
          <div>
            <p className={looking ? 'photo-status looking' : 'photo-status'} role="status">
              {PHOTO_MESSAGES[photo.status]}
            </p>
            <p className="meta">
              {t('Photos are not saved.', '照片不會被儲存。')}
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
                disabled={looking}
                onChange={(e) => {
                  setDraftItem({ turn, value: e.target.value })
                }}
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
                ref={amountInput}
                type="text"
                inputMode="decimal"
                className="num"
                value={amount}
                disabled={looking}
                onChange={(e) => setAmount(e.target.value)}
                autoComplete="off"
              />
            </label>
            <FieldError error={error} field="amount" />
            <PaymentChips value={payment} onChange={setPayment} />
            <FieldError error={error} field="payment_method" />
            <label className="field">
              <span>{t('Date', '日期')}</span>
              <input
                type="date"
                value={date}
                disabled={looking}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <FieldError error={error} field="occurred_on" />
            <FieldError error={error} field={null} />
          </>
        )}
        <div className="actions">
          {!broken && (
            <button type="submit" className="primary" disabled={looking}>
              {t('Add', '新增')}
            </button>
          )}
          {photo.status !== 'offline' && (
            <button type="button" onClick={onRetake}>
              {t('Retake', '再拍一次')}
            </button>
          )}
          <button type="button" onClick={requestClose}>
            {t('Cancel', '取消')}
          </button>
        </div>
      </form>
    </dialog>
  )
}
