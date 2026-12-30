import { ValidationError, type ValidationField } from '../lib/validate'
import { UserError } from '../lib/userError'
import { t } from '../lib/locale'

export interface FormError {
  field: ValidationField | null
  message: string
}

export function toFormError(error: unknown): FormError {
  return {
    field: error instanceof ValidationError ? error.field : null,
    message: error instanceof UserError
      ? error.message
      : t('Something went wrong. Please try again.', '無法完成操作，請再試一次。'),
  }
}
