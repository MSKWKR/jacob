import { useId } from 'react'
import type { PaymentMethod } from '../lib/types'
import { PAYMENT_LABELS } from './format'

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
      <legend className="sr-only">Payment</legend>
      {(Object.keys(PAYMENT_LABELS) as PaymentMethod[]).map((method) => (
        <label key={method}>
          <input
            type="radio"
            name={name}
            value={method}
            checked={value === method}
            onChange={() => onChange(method)}
          />
          <span>{PAYMENT_LABELS[method]}</span>
        </label>
      ))}
    </fieldset>
  )
}
