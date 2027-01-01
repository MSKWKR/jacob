import { readFile } from 'node:fs/promises'
import type { Route } from '@playwright/test'
import { expect, test } from './fixtures'
import { add, connect, goTo, openApp, openEntry, row } from './phone'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

test('Sync now reports slow, unreachable, repeat-failed, 429, 500, and recovered sync states', async ({
  page,
  server,
}) => {
  await openApp(page)
  await connect(page, server)
  await goTo(page, 'Settings')

  const account = page.getByRole('region', { name: 'Account' })
  await expect(account.getByRole('status')).toHaveText('Connected and synced.')

  // Hold /api/v1/sync to verify pending state while Sign out remains available.
  const holdArrived = deferred()
  const holdRelease = deferred()
  const holdSync = async (route: Route) => {
    holdArrived.resolve()
    await holdRelease.promise
    await route.fallback()
  }
  await page.route('**/api/v1/sync', holdSync)

  await account.getByRole('button', { name: 'Sync now', exact: true }).click()
  await holdArrived.promise

  const syncingButton = account.getByRole('button', { name: 'Syncing…', exact: true })
  await expect(syncingButton).toBeDisabled()
  await expect(syncingButton).toHaveAttribute('aria-busy', 'true')
  await expect(account.getByRole('button', { name: 'Sign out', exact: true })).toBeEnabled()
  await expect(account.getByRole('status')).toHaveText('Syncing…')

  holdRelease.resolve()
  await page.unroute('**/api/v1/sync', holdSync)
  const syncButton = account.getByRole('button', { name: 'Sync now', exact: true })
  await expect(syncButton).toBeEnabled()
  await expect(syncButton).toHaveAttribute('aria-busy', 'false')
  await expect(account.getByRole('status')).toHaveText('Connected and synced.')

  // Unreachable network shows alert and returns button to Sync now.
  const abortSync = (route: Route) => route.abort('internetdisconnected')
  await page.route('**/api/v1/sync', abortSync)
  await syncButton.click()
  await expect(account.getByRole('alert')).toHaveText(
    'Server unreachable. Check Tailscale and the server.',
  )
  await expect(syncButton).toBeEnabled()

  // Repeat tap while still aborted visibly passes through Syncing… and re-displays the alert.
  await page.unroute('**/api/v1/sync', abortSync)
  const repeatArrived = deferred()
  const repeatRelease = deferred()
  const heldAbortSync = async (route: Route) => {
    repeatArrived.resolve()
    await repeatRelease.promise
    await route.abort('internetdisconnected')
  }
  await page.route('**/api/v1/sync', heldAbortSync)
  await syncButton.click()
  await repeatArrived.promise
  await expect(syncingButton).toBeDisabled()
  await expect(syncingButton).toHaveAttribute('aria-busy', 'true')
  await expect(account.getByRole('status')).toHaveText('Syncing…')
  repeatRelease.resolve()
  await expect(account.getByRole('alert')).toHaveText(
    'Server unreachable. Check Tailscale and the server.',
  )
  await expect(syncButton).toBeEnabled()
  await page.unroute('**/api/v1/sync', heldAbortSync)

  // HTTP 429 reports busy.
  const busySync = (route: Route) =>
    route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Rate limit exceeded' }),
    })
  await page.route('**/api/v1/sync', busySync)
  await syncButton.click()
  await expect(account.getByRole('alert')).toContainText('Sync is busy')
  await page.unroute('**/api/v1/sync', busySync)

  // HTTP 500 reports status code without leaking internals.
  const serverErrorSync = (route: Route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Internal error' }),
    })
  await page.route('**/api/v1/sync', serverErrorSync)
  await syncButton.click()
  await expect(account.getByRole('alert')).toContainText('The server answered 500')
  await page.unroute('**/api/v1/sync', serverErrorSync)

  // Restoring the network recovers cleanly.
  await syncButton.click()
  await expect(account.getByRole('status')).toHaveText('Connected and synced.')
  await expect(account.getByRole('alert')).toHaveCount(0)
})

test('saves locally on Slow 3G, keeps entries pending during an offline flap, and syncs on reconnect', async ({
  page,
  server,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'CDP network emulation is Chromium-only')

  await openApp(page)
  await connect(page, server)

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 400,
    downloadThroughput: 50 * 1024,
    uploadThroughput: 50 * 1024,
  })

  await add(page, 'chicken bento 90')
  await expect(row(page, /chicken bento NT\$90/)).toBeVisible()

  const dialog = await openEntry(page, /chicken bento/)
  await dialog.getByLabel('Amount', { exact: true }).fill('95')
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, /chicken bento NT\$95/)).toBeVisible()

  const bannerStatus = page.getByRole('banner').getByRole('status')
  await expect(row(page, /chicken bento NT\$95 Food/)).toBeVisible({ timeout: 15_000 })
  await expect(bannerStatus).toHaveText('Synced', { timeout: 15_000 })
  await expect
    .poll(() => server.entries('item', 'amount', 'category'))
    .toEqual([{ item: 'chicken bento', amount: 95, category: 'Food' }])

  // Flap offline mid-use: new entry saves locally and stays pending.
  await cdp.send('Network.emulateNetworkConditions', {
    offline: true,
    latency: 0,
    downloadThroughput: 0,
    uploadThroughput: 0,
  })

  await add(page, 'oolong tea 35')
  await expect(row(page, /oolong tea NT\$35 Pending category/)).toBeVisible()
  await expect(bannerStatus).toHaveText('Not synced: server unreachable', { timeout: 10_000 })

  // Restore connectivity: pending entry classifies and syncs automatically.
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  })

  await expect(row(page, /oolong tea NT\$35 Shopping/)).toBeVisible({ timeout: 15_000 })
  await expect(bannerStatus).toHaveText('Synced', { timeout: 15_000 })
  await expect
    .poll(() => server.entries('item', 'amount', 'category'))
    .toEqual([
      { item: 'chicken bento', amount: 95, category: 'Food' },
      { item: 'oolong tea', amount: 35, category: 'Shopping' },
    ])
})

test('PhotoSheet handles offline and 500 identification errors while allowing manual entry', async ({
  page,
  server,
}) => {
  await openApp(page)
  await connect(page, server)

  const pngBase64 = await page.evaluate(() =>
    document.createElement('canvas').toDataURL('image/png').split(',')[1],
  )
  const photoFile = {
    name: 'receipt.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pngBase64, 'base64'),
  }

  // Offline / unreachable photo identification.
  const offlinePhoto = (route: Route) => route.abort('internetdisconnected')
  await page.route('**/api/v1/photo-identify*', offlinePhoto)
  await page.getByLabel('Take photo', { exact: true }).setInputFiles(photoFile)

  const dialog = page.getByRole('dialog', { name: 'Add from photo' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('status')).toContainText("Offline — couldn't identify the photo")
  await expect(dialog.getByRole('button', { name: 'Retake', exact: true })).toHaveCount(0)

  await dialog.getByLabel('Item', { exact: true }).fill('iced coffee')
  await dialog.getByLabel('Amount', { exact: true }).fill('65')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, /iced coffee NT\$65/)).toBeVisible()
  await page.unroute('**/api/v1/photo-identify*', offlinePhoto)

  // Server 500 during photo identification.
  const brokenPhoto = (route: Route) =>
    route.fulfill({
      status: 500,
      contentType: 'application/json',
      body: JSON.stringify({ detail: 'Vision service unavailable' }),
    })
  await page.route('**/api/v1/photo-identify*', brokenPhoto)
  await page.getByLabel('Take photo', { exact: true }).setInputFiles(photoFile)

  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('status')).toContainText(
    'Photo identification is unavailable right now',
  )
  await expect(dialog.getByRole('button', { name: 'Retake', exact: true })).toBeVisible()

  await dialog.getByLabel('Item', { exact: true }).fill('pork bento')
  await dialog.getByLabel('Amount', { exact: true }).fill('110')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, /pork bento NT\$110/)).toBeVisible()
})

test('DataFiles falls back to Save file on navigator.share NotAllowedError and alerts on corrupt JSON', async ({
  page,
  server,
}, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'canShare', {
      configurable: true,
      value: () => true,
    })
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async () => {
        throw new DOMException('not allowed', 'NotAllowedError')
      },
    })
  })

  await openApp(page)
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await expect(row(page, /chicken bento NT\$90 Food/)).toBeVisible()

  await goTo(page, 'Settings')
  const filesSection = page.getByRole('region', { name: 'Your data' })
  await filesSection.getByRole('button', { name: 'Export JSON', exact: true }).click()

  await expect(filesSection.getByRole('status')).toHaveText(
    /^jacob-\d{4}-\d{2}-\d{2}\.json is ready\. Tap "Save file" to save it\.$/,
  )
  const saveButton = filesSection.getByRole('button', { name: 'Save file', exact: true })
  await expect(saveButton).toBeVisible()

  const [download] = await Promise.all([page.waitForEvent('download'), saveButton.click()])
  expect(download.suggestedFilename()).toMatch(/^jacob-\d{4}-\d{2}-\d{2}\.json$/)
  const savedPath = testInfo.outputPath(download.suggestedFilename())
  await download.saveAs(savedPath)
  const exported = JSON.parse(await readFile(savedPath, 'utf8')) as {
    app: string
    version: number
    entries: unknown[]
  }
  expect(exported).toMatchObject({ app: 'jacob', version: 1 })
  expect(exported.entries).toHaveLength(1)
  await expect(filesSection.getByRole('status')).toHaveText(
    /^Exported jacob-\d{4}-\d{2}-\d{2}\.json\.$/,
  )
  await expect(saveButton).toHaveCount(0)

  // Corrupt JSON import surfaces an alert and keeps controls enabled for retry.
  const importJsonInput = filesSection.getByLabel('Import JSON', { exact: true })
  await importJsonInput.setInputFiles({
    name: 'corrupt.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{not valid json'),
  })
  await expect(filesSection.getByRole('alert')).toHaveText('This file is not JSON.')
  await expect(importJsonInput).toBeEnabled()
  await expect(filesSection.getByLabel('Import CSV', { exact: true })).toBeEnabled()
  await expect(filesSection.getByRole('button', { name: 'Export JSON', exact: true })).toBeEnabled()
})
