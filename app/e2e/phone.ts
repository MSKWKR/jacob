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

export async function signInAs(page: Page, email: string, password: string): Promise<void> {
  await page.getByLabel('Email', { exact: true }).fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
}

export async function connect(page: Page, server: ApiServer): Promise<void> {
  await signInAs(page, server.email, server.password)
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
}

export async function add(page: Page, text: string): Promise<void> {
  const box = page.getByRole('textbox', { name: 'New entry' })
  await box.fill(text)
  await page.getByRole('button', { name: 'Add entry', exact: true }).click()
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
  await expect(page.locator('dialog')).toHaveCount(0)
  await expect(row(page, name)).toHaveCount(0)
}
