// What the owner does on the phone, by accessible names.
import { expect, type Page } from '@playwright/test'
import { TIME_ZONE } from './env'
import type { ApiServer } from './server'

/** Today on the phone, which is not the UTC date for eight hours of the day. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(new Date())
}

export async function openApp(page: Page): Promise<void> {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'JACOB' })).toBeVisible()
}

export async function goTo(page: Page, tab: 'Entries' | 'Summary' | 'Settings'): Promise<void> {
  await page.getByRole('tab', { name: tab }).click()
}

/** Resolves once the whole app shell is cached. */
export async function serviceWorkerReady(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
}

export async function saveAndTest(page: Page, url: string, token: string): Promise<void> {
  await goTo(page, 'Settings')
  await page.getByLabel('Server URL', { exact: true }).fill(url)
  await page.getByLabel('Token', { exact: true }).fill(token)
  await page.getByRole('button', { name: 'Save and test' }).click()
}

export async function connect(page: Page, server: ApiServer): Promise<void> {
  await saveAndTest(page, server.url, server.token)
  await expect(page.getByText('OK. Connected and synced.')).toBeVisible()
  await goTo(page, 'Entries')
}

export async function add(page: Page, text: string): Promise<void> {
  const box = page.getByRole('textbox', { name: 'What did you buy?' })
  await box.fill(text)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(box).toHaveValue('')
}

export function row(page: Page, name: RegExp) {
  return page.getByRole('region', { name: 'Recent entries' }).getByRole('button', { name })
}

export async function openEntry(page: Page, name: RegExp) {
  await row(page, name).click()
  const dialog = page.getByRole('dialog', { name: 'Edit entry' })
  await expect(dialog).toBeVisible()
  return dialog
}

export async function deleteRow(page: Page, name: RegExp): Promise<void> {
  const dialog = await openEntry(page, name)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  await dialog.getByRole('button', { name: 'Yes, delete' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, name)).toHaveCount(0)
}
