import defaults from '../../../config/categories.json'
import { db, getMeta, setMeta } from './db'
import type { PaymentMethod } from './types'

export interface Settings {
  token: string
  refreshToken: string
  tokenExpiresAt: number
  ledger: string | null
  email: string | null
  emailVerified: boolean
  lastPaymentMethod: PaymentMethod | null
}

export function isSignedIn(settings: Settings | undefined): boolean {
  return Boolean(settings?.ledger && settings.emailVerified && (settings.token || settings.refreshToken))
}

export async function getSettings(): Promise<Settings> {
  return db.transaction('r', db.meta, async () => ({
    token: (await getMeta<string>('token')) ?? '',
    refreshToken: (await getMeta<string>('refresh_token')) ?? '',
    tokenExpiresAt: (await getMeta<number>('token_expires_at')) ?? 0,
    ledger: (await getMeta<string>('ledger')) ?? null,
    email: (await getMeta<string>('email')) ?? null,
    emailVerified: (await getMeta<boolean>('email_verified')) ?? false,
    lastPaymentMethod: (await getMeta<PaymentMethod>('last_payment_method')) ?? null,
  }))
}

export async function getLastPaymentMethod(): Promise<PaymentMethod | null> {
  return (await getMeta<PaymentMethod>('last_payment_method')) ?? null
}

/** Saves only the fields given. */
export async function saveSettings(patch: Pick<Settings, 'lastPaymentMethod'>): Promise<void> {
  await db.transaction('rw', db.meta, async () => {
    const previous = (await getMeta<PaymentMethod>('last_payment_method')) ?? null
    if (previous !== patch.lastPaymentMethod) {
      await setMeta('last_payment_method', patch.lastPaymentMethod)
    }
  })
}

/** The server's list once synced, the bundled one before that. */
export async function getCategories(): Promise<string[]> {
  return (await getMeta<string[]>('categories')) ?? defaults.map((category) => category.name)
}
