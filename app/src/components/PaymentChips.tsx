import { Icon } from './Icon'
import { useId } from 'react'
import { t } from '../lib/locale'
import type { PaymentMethod } from '../lib/types'
import { PAYMENT_LABELS } from './format'

const METHODS = Object.keys(PAYMENT_LABELS) as PaymentMethod[]

export function PaymentChips({
  value,
  onChange,
  disabled = false,
}: {
  value: PaymentMethod | null
  onChange: (value: PaymentMethod) => void
  disabled?: boolean
}) {
  const name = useId()

  return (
    <fieldset className="chips" disabled={disabled}>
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
          <span><Icon name={method} />{PAYMENT_LABELS[method]}</span>
        </label>
      ))}
    </fieldset>
  )
}
