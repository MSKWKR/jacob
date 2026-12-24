import defaults from '../../../config/categories.json'
import { db, getMeta, setMeta } from './db'
import type { PaymentMethod } from './types'

export interface Settings {
  /** An origin such as `https://host`, or '' when not set. */
  serverUrl: string
  token: string
  lastPaymentMethod: PaymentMethod | null
}

/** Returns the origin to call, or '' for blank input. Throws an Error with a readable message. */
export function normalizeServerUrl(input: string): string {
  const text = input.trim()
  if (!text) return ''
  let url: URL
  try {
    url = new URL(text.includes('://') ? text : `https://${text}`)
  } catch {
    throw new Error('That is not a valid server address.')
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('The server address must start with https://')
  }
  return url.origin
}

export async function getSettings(): Promise<Settings> {
  return db.transaction('r', db.meta, async () => ({
    serverUrl: (await getMeta<string>('server_url')) ?? '',
    token: (await getMeta<string>('token')) ?? '',
    lastPaymentMethod: (await getMeta<PaymentMethod>('last_payment_method')) ?? null,
  }))
}

/** Saves only the fields given. Throws (and saves nothing) if the server address is invalid. */
export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  const serverUrl = patch.serverUrl === undefined ? undefined : normalizeServerUrl(patch.serverUrl)
  await db.transaction('rw', db.meta, async () => {
    if (serverUrl !== undefined) await setMeta('server_url', serverUrl)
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
