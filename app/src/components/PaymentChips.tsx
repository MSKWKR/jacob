import { Icon } from '../demo/Icon'
import { useId } from 'react'
import { t } from '../lib/locale'
import type { PaymentMethod } from '../lib/types'
import { PAYMENT_LABELS } from './format'

const METHODS = Object.keys(PAYMENT_LABELS) as PaymentMethod[]

export function PaymentChips({
  value,
  onChange,
}: {
  value: PaymentMethod | null
  onChange: (value: PaymentMethod) => void
}) {
  const name = useId()

  return (
    <fieldset className="chips">
      <legend className="sr-only">{t('Payment', '付款方式')}</legend>
      {METHODS.map((method) => (
        <label key={method}>
          <input
            type="radio"
            name={name}
            value={method}
            checked={value === method}
            onChange={() => onChange(method)}
          />
          <span>{import.meta.env.MODE === 'demo' && <Icon name={method} />}{PAYMENT_LABELS[method]}</span>
        </label>
      ))}
      {/* Clip the selected colors together so the text stays readable throughout the slide. */}
      {import.meta.env.MODE !== 'demo' && value && (
        <span className="chips-indicator" aria-hidden="true" data-method={value}>
          {METHODS.map((method) => <span key={method}>{PAYMENT_LABELS[method]}</span>)}
        </span>
      )}
    </fieldset>
  )
}
