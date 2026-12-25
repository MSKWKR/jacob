import defaults from '../../../config/categories.json'
import { db, getMeta, setMeta } from './db'
import type { PaymentMethod } from './types'

export interface Settings {
  token: string
  lastPaymentMethod: PaymentMethod | null
}

export async function getSettings(): Promise<Settings> {
  return db.transaction('r', db.meta, async () => ({
    token: (await getMeta<string>('token')) ?? '',
    lastPaymentMethod: (await getMeta<PaymentMethod>('last_payment_method')) ?? null,
  }))
}

/** Saves only the fields given. */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    if (patch.token !== undefined) await setMeta('token', patch.token.trim())
    if (patch.lastPaymentMethod !== undefined) {
      await setMeta('last_payment_method', patch.lastPaymentMethod)
    }
  })
}

/** The server's list once synced, the bundled one before that. */
export async function getCategories(): Promise<string[]> {
  return (await getMeta<string[]>('categories')) ?? defaults.map((category) => category.name)
}
