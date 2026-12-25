import { ValidationError, type ValidationField } from '../lib/validate'
import { ApiError } from '../lib/api'
import { t } from '../lib/locale'

export interface FormError {
  field: ValidationField | null
  message: string
}

export function toFormError(error: unknown): FormError {
  const field = error instanceof ValidationError ? error.field : null
  const message = error instanceof Error ? error.message : 'Something went wrong.'
  const guidance = {
    item: '請輸入有效的品項名稱（最多 500 個字元）。',
    amount: '請輸入大於 0 且小於 10 億的金額。',
    occurred_on: '請輸入有效日期。',
    payment_method: '請選擇現金、刷卡或貨到付款。',
    category: '請選擇有效的類別。',
  }
  return {
    field,
    message: error instanceof ApiError ? message : t(message, field ? guidance[field] : '無法完成操作，請再試一次。'),
  }
}
