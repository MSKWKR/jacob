import defaults from '../../../config/categories.json'
import { ApiError, postJson } from './api'
import { db, getMeta, setMeta } from './db'
import { t } from './locale'
import type { PaymentMethod } from './types'

export interface Settings {
  token: string
  ledger: string | null
  lastPaymentMethod: PaymentMethod | null
}

export async function getSettings(): Promise<Settings> {
  return db.transaction('r', db.meta, async () => ({
    token: (await getMeta<string>('token')) ?? '',
    ledger: (await getMeta<string>('ledger')) ?? null,
    lastPaymentMethod: (await getMeta<PaymentMethod>('last_payment_method')) ?? null,
  }))
}

/** Saves only the fields given. */
export async function saveSettings(patch: Pick<Settings, 'lastPaymentMethod'>): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    await setMeta('last_payment_method', patch.lastPaymentMethod)
  })
}

/** Pair this installation once. Subsequent codes must belong to the same ledger. */
export async function pairDevice(code: string): Promise<void> {
  const token = code.trim()
  const session = await postJson({ token }, '/api/v1/session', {}, 10_000)
  const ledger = (session as { ledger?: unknown } | null)?.ledger
  if (typeof ledger !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(ledger)) {
    throw new ApiError('server', t('The server sent an unexpected answer.', '伺服器回應格式有誤。'))
  }
  await db.transaction('rw', db.meta, async () => {
    const current = await getMeta<string>('ledger')
    if (current && current !== ledger) {
      throw new ApiError('wrong_ledger', t('This device code belongs to another ledger.', '此裝置代碼屬於其他帳本。'))
    }
    await setMeta('ledger', ledger)
    await setMeta('token', token)
  })
}

/** The server's list once synced, the bundled one before that. */
export async function getCategories(): Promise<string[]> {
  return (await getMeta<string[]>('categories')) ?? defaults.map((category) => category.name)
}
