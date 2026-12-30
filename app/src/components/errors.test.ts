import { expect, it, vi } from 'vitest'
import { addEntry } from '../lib/entries'
import { toFormError } from './errors'
import { signIn } from '../lib/firebaseAuth'
import { decodeCsvBytes, readCsvTable } from '../lib/csvImport'
import { importJson } from '../lib/exporter'

vi.mock('../lib/locale', () => ({
  t: (_english: string, traditionalChinese: string) => traditionalChinese,
}))

it('keeps localized input guidance and hides unexpected errors', async () => {
  expect(await addEntry({ item: 'Tea', amount: 0, payment_method: null }).catch(toFormError))
    .toEqual({ field: 'amount', message: '請輸入大於 0 且小於 10 億的金額。' })
  expect(await signIn('', '').catch(toFormError)).toMatchObject({ message: '請輸入電子郵件地址。' })
  expect(await importJson(new Blob(['{'])).catch(toFormError)).toMatchObject({
    message: '這個檔案不是 JSON 格式。',
  })
  expect(await Promise.resolve().then(() => decodeCsvBytes(new ArrayBuffer(0))).catch(toFormError))
    .toMatchObject({ message: '這個檔案是空的。' })
  expect(readCsvTable('date,,amount\n2026-03-01,tea,50').headers[1]).toBe('第 2 欄')
  expect(toFormError(new Error('private')).message).toBe('無法完成操作，請再試一次。')
})
