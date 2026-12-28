import { readFile } from 'node:fs/promises'
import { expect, test } from './fixtures'
import { add, connect, deleteRow, goTo, openApp, openEntry, row, serviceWorkerReady } from './phone'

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
