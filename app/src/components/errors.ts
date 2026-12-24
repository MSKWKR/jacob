import { ValidationError, type ValidationField } from '../lib/validate'

export interface FormError {
  field: ValidationField | null
  message: string
}

export function toFormError(error: unknown): FormError {
  return {
    field: error instanceof ValidationError ? error.field : null,
    message: error instanceof Error ? error.message : 'Something went wrong.',
  }
}
