import { readFile } from 'node:fs/promises'
import { expect, test } from './fixtures'
import { add, connect, deleteRow, goTo, openApp, openEntry, row, serviceWorkerReady } from './phone'

test('a waiting update moves from the desktop banner to mobile Settings', async ({ page, server }) => {
  // A distinct worker URL lets the app's normal registration install a waiting update.
  await page.goto('/health')
  await page.evaluate(async () => {
    await navigator.serviceWorker.register('/sw.js?previous')
    await navigator.serviceWorker.ready
  })
  await openApp(page)
  const update = page.getByRole('button', { name: 'Update ready' })
  const bannerUpdate = page.getByRole('banner').locator(update)
  const settingsUpdate = page.getByRole('tabpanel').locator(update)
  await expect(update).toBeVisible()
  await expect(bannerUpdate).toHaveCount(0)
  await connect(page, server)
  await expect(update).toHaveCount(0)
  await goTo(page, 'Settings')
  await expect(settingsUpdate).toBeVisible()

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(bannerUpdate).toBeVisible()
  await expect(update).toHaveCount(1)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(settingsUpdate).toBeVisible()
  await Promise.all([page.waitForEvent('load'), settingsUpdate.click()])
  await expect(page.getByRole('button', { name: 'Sync now' })).toBeVisible()
  await expect(update).toHaveCount(0)
})

test('the app shell loads offline after pairing', async ({ page, context, server }) => {
  await openApp(page)
  await connect(page, server)
  await serviceWorkerReady(page)
  await context.setOffline(true)

  // Offline emulation alone would not show that the files came from the cache.
  const fromNetwork: string[] = []
  page.on('response', (response) => {
    if (!response.fromServiceWorker()) fromNetwork.push(response.url())
  })
  const document = await page.reload()

  expect(document!.fromServiceWorker()).toBe(true)
  await expect(page.getByRole('textbox', { name: 'New entry' })).toBeVisible()
  await goTo(page, 'Summary')
  await expect(page.getByText(/No entries in/)).toBeVisible()
  expect(fromNetwork).toEqual([])
})

test('a photo theme can be selected for the first time offline', async ({ page, context, server }) => {
  await openApp(page)
  await connect(page, server)
  await serviceWorkerReady(page)
  await context.setOffline(true)
  await page.reload()

  await goTo(page, 'Settings')
  const themes = page.getByRole('combobox', { name: 'Color theme' })
  await themes.selectOption('reze')
  const photo = page.waitForResponse(/\/reze-[^/]+\.webp$/)
  await goTo(page, 'Entries')
  const response = await photo
  expect(response.fromServiceWorker()).toBe(true)
  expect(response.ok()).toBe(true)
  const card = page.locator('.spending-card')
  await page.reload()
  await expect(card).toHaveCSS('background-image', /\.webp/)

  await goTo(page, 'Settings')
  await themes.selectOption('metal-gear')
  const snakePhoto = page.waitForResponse(/\/metal-gear-[^/]+\.webp$/)
  await goTo(page, 'Entries')
  const snakeResponse = await snakePhoto
  expect(snakeResponse.fromServiceWorker()).toBe(true)
  expect(snakeResponse.ok()).toBe(true)
  await expect(card).toHaveCSS('background-image', /metal-gear-[^/]+\.webp/)

  const darkSnakePhoto = page.waitForResponse(/\/metal-gear-dark-[^/]+\.webp$/)
  await page.emulateMedia({ colorScheme: 'dark' })
  const darkSnakeResponse = await darkSnakePhoto
  expect(darkSnakeResponse.fromServiceWorker()).toBe(true)
  expect(darkSnakeResponse.ok()).toBe(true)
  await expect(card).toHaveCSS('background-image', /metal-gear-dark-[^/]+\.webp/)
  await page.emulateMedia({ colorScheme: 'light' })

  await goTo(page, 'Settings')
  await themes.selectOption('default')
  await goTo(page, 'Entries')
  await expect(card).not.toHaveCSS('background-image', /url\(/)
})

test('adds entries offline after pairing, and keeps them', async ({ page, context, server }) => {
  await openApp(page)
  await connect(page, server)
  await serviceWorkerReady(page)
  await context.setOffline(true)

  await add(page, 'chicken bento 90')

  await expect(row(page, /chicken bento NT\$90 Pending category/)).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Not synced: server unreachable')
  await page.reload()
  await expect(row(page, /chicken bento NT\$90 Pending category/)).toBeVisible()
})

test('exports JSON and imports it into a fresh phone', async ({ page, context, browser, server }, testInfo) => {
  await openApp(page)
  await connect(page, server)
  await context.setOffline(true)
  await add(page, 'chicken bento 90')
  await add(page, 'oolong tea 35')
  await add(page, 'typo 1')
  const dialog = await openEntry(page, /chicken bento/)
  await dialog.getByLabel('Category').selectOption('Food')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, /chicken bento NT\$90 Food/)).toBeVisible()
  await deleteRow(page, /typo/)

  await goTo(page, 'Settings')
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export JSON' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^jacob-\d{4}-\d{2}-\d{2}\.json$/)
  const file = testInfo.outputPath(download.suggestedFilename())
  await download.saveAs(file)
  const data = JSON.parse(await readFile(file, 'utf8'))
  expect(data).toMatchObject({ app: 'jacob', version: 1 })
  expect(data.entries).toHaveLength(3)

  const fresh = await browser.newContext()
  await server.firebase.attach(fresh)
  const phone = await fresh.newPage()
  await openApp(phone)
  await connect(phone, server)
  await fresh.setOffline(true)
  await goTo(phone, 'Settings')
  await phone.getByLabel('Import JSON').setInputFiles(file)
  await expect(phone.getByText('Imported 3 entries and 1 item mappings.')).toBeVisible()
  await goTo(phone, 'Entries')
  await expect(row(phone, /chicken bento NT\$90 Food/)).toBeVisible()
  await expect(row(phone, /oolong tea NT\$35 Pending category/)).toBeVisible()
  await expect(row(phone, /typo/)).toHaveCount(0)
  await fresh.close()
})
