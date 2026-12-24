import type { ValidationField } from '../lib/validate'
import type { FormError } from './errors'

export function FieldError({
  error,
  field,
  id,
}: {
  error: FormError | null
  field: ValidationField | null
  id?: string
}) {
  if (!error || error.field !== field) return null
  return (
    <p className="error" role="alert" id={id}>
      {error.message}
    </p>
  )
}
