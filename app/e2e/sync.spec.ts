import { expect, test } from './fixtures'
import {
  add,
  connect,
  deleteRow,
  goTo,
  openApp,
  openEntry,
  row,
  saveAndTest,
  today,
} from './phone'

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('classifies a new entry once the server is configured', async ({ page, server }) => {
  await connect(page, server)
  await page.getByRole('group', { name: 'Payment' }).getByRole('radio', { name: 'Cash' }).check()

  await add(page, 'chicken bento 90')

  await expect(row(page, /chicken bento 90 Food Cash/)).toBeVisible()
  await expect
    .poll(() => server.entries('item', 'amount', 'category', 'status', 'source', 'occurred_on'))
    .toEqual([
      {
        item: 'chicken bento',
        amount: 90,
        category: 'Food',
        status: 'ok',
        source: 'jev',
        occurred_on: today(),
      },
    ])
})

test('classifies a Chinese item typed without spaces', async ({ page, server }) => {
  await connect(page, server)

  await add(page, '雞腿便當90')

  await expect(row(page, /雞腿便當 90 Food/)).toBeVisible()
  await expect
    .poll(() => server.entries('item', 'amount', 'category'))
    .toEqual([{ item: '雞腿便當', amount: 90, category: 'Food' }])
})

test('a confirmed category is remembered, also offline', async ({ page, context, server }) => {
  await connect(page, server)
  await add(page, 'mystery thing 50')

  await expect(page.getByRole('heading', { name: 'Needs review' })).toBeVisible()
  const select = page.getByRole('combobox', { name: 'Category for mystery thing' })
  await expect(select).toHaveValue('Other')
  await select.selectOption('Education')
  await page.getByRole('button', { name: 'Confirm Education for mystery thing' }).click()

  await expect(page.getByRole('heading', { name: 'Needs review' })).toBeHidden()
  await expect(row(page, /mystery thing 50 Education/)).toBeVisible()
  await expect
    .poll(async () => (await server.rows()).item_mappings)
    .toMatchObject([{ item: 'mystery thing', category: 'Education', source: 'user' }])

  await context.setOffline(true)
  await add(page, 'mystery thing 60')
  await expect(row(page, /mystery thing 60 Education/)).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Needs review' })).toBeHidden()
})

test('edits and deletes reach the server', async ({ page, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await expect(row(page, /chicken bento 90 Food/)).toBeVisible()
  await expect.poll(() => server.entries('category')).toEqual([{ category: 'Food' }])

  const dialog = await openEntry(page, /chicken bento/)
  await dialog.getByLabel('Item').fill('pork bento')
  await dialog.getByLabel('Amount').fill('105.5')
  await dialog.getByLabel('Category').selectOption('Clothes')
  await dialog.getByLabel('Date', { exact: true }).fill('2026-01-15')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect(row(page, /pork bento 105\.5 Clothes/)).toBeVisible()
  const edited = { item: 'pork bento', amount: 105.5, category: 'Clothes' }
  await expect
    .poll(() => server.entries('item', 'amount', 'category', 'occurred_on', 'deleted'))
    .toEqual([{ ...edited, occurred_on: '2026-01-15', deleted: 0 }])

  await deleteRow(page, /pork bento/)
  await expect
    .poll(() => server.entries('item', 'deleted'))
    .toEqual([{ item: 'pork bento', deleted: 1 }])
})

test('a fresh phone gets everything back from the server', async ({ page, browser, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await add(page, 'mystery thing 50')
  await add(page, 'typo 1')
  await page.getByRole('combobox', { name: 'Category for mystery thing' }).selectOption('Education')
  await page.getByRole('button', { name: 'Confirm Education for mystery thing' }).click()
  await expect(row(page, /typo 1 Shopping/)).toBeVisible()
  await deleteRow(page, /typo/)
  await expect
    .poll(() => server.entries('item', 'category', 'deleted'))
    .toEqual([
      { item: 'chicken bento', category: 'Food', deleted: 0 },
      { item: 'mystery thing', category: 'Education', deleted: 0 },
      { item: 'typo', category: 'Shopping', deleted: 1 },
    ])
  const before = await server.rows()

  // A new context has no IndexedDB, cache or service worker: the wiped phone.
  await page.close()
  const fresh = await browser.newContext()
  const phone = await fresh.newPage()
  await openApp(phone)
  await expect(phone.getByRole('heading', { name: 'Set up this device' })).toBeVisible()
  await connect(phone, server)

  await expect(row(phone, /chicken bento 90 Food/)).toBeVisible()
  await expect(row(phone, /mystery thing 50 Education/)).toBeVisible()
  await expect(row(phone, /typo/)).toHaveCount(0)
  expect(await server.rows()).toEqual(before)
  // The item mappings came back too.
  await fresh.setOffline(true)
  await add(phone, 'mystery thing 70')
  await expect(row(phone, /mystery thing 70 Education/)).toBeVisible()
  await fresh.close()
})

test('a server that lost its database is refilled by the phone', async ({ page, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await add(page, 'mystery thing 50')
  await add(page, 'typo 1')
  await page.getByRole('button', { name: 'Confirm Other for mystery thing' }).click()
  await expect(row(page, /typo 1 Shopping/)).toBeVisible()
  await deleteRow(page, /typo/)
  await expect
    .poll(() => server.entries('category', 'deleted'))
    .toEqual([
      { category: 'Food', deleted: 0 },
      { category: 'Other', deleted: 0 },
      { category: 'Shopping', deleted: 1 },
    ])
  await goTo(page, 'Settings')
  await expect(page.getByText('Changes not yet on the server').locator('+ dd')).toHaveText('0')
  const before = await server.rows()

  await server.replaceDatabase()
  expect(await server.rows()).toEqual({ entries: [], item_mappings: [] })
  await page.getByRole('button', { name: 'Sync now' }).click()

  const byKey = <T extends { id?: string; item: string }>(rows: T[]) =>
    [...rows].sort((a, b) => (a.id ?? a.item).localeCompare(b.id ?? b.item))
  await expect
    .poll(async () => {
      const { entries, item_mappings } = await server.rows()
      return { entries: byKey(entries), item_mappings: byKey(item_mappings) }
    })
    .toEqual({ entries: byKey(before.entries), item_mappings: byKey(before.item_mappings) })
})

test('entries stay pending while the server is down, then get classified', async ({
  page,
  context,
  server,
}) => {
  await connect(page, server)
  await server.stop()

  await add(page, 'chicken bento 90')
  const status = page.getByRole('banner').getByRole('status')
  await expect(status).toHaveText('Not synced: server unreachable')
  await expect(row(page, /chicken bento 90 Pending category/)).toBeVisible()

  await server.start()
  // The app retries when the phone comes back online.
  await context.setOffline(true)
  await context.setOffline(false)

  await expect(row(page, /chicken bento 90 Food/)).toBeVisible()
  await expect(status).toHaveText('Synced')
  await expect
    .poll(() => server.entries('item', 'category', 'status'))
    .toEqual([{ item: 'chicken bento', category: 'Food', status: 'ok' }])
})

test('says so when the device code is wrong', async ({ page }) => {
  await saveAndTest(page, 'x'.repeat(64))

  await expect(page.getByRole('alert')).toHaveText('The server rejected the device code.')
  await expect(page.getByRole('tablist')).toHaveCount(0)
})

test('refuses to send local entries to another ledger when changing the device code', async ({ page, browser, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await goTo(page, 'Settings')
  await page.getByLabel('Device code').fill(server.otherToken)
  await page.getByRole('button', { name: 'Update code' }).click()
  await expect(page.getByRole('alert')).toHaveText('This device code belongs to another ledger.')

  const other = await browser.newContext({ locale: 'zh-TW' })
  try {
    const phone = await other.newPage()
    await openApp(phone)
    await phone.getByLabel('裝置代碼').fill(server.otherToken)
    await phone.getByRole('button', { name: '連接' }).click()
    await expect(phone.getByRole('tab', { name: '記帳' })).toBeVisible()
    await expect(phone.getByText('chicken bento')).toHaveCount(0)
    await phone.getByRole('textbox', { name: '買了什麼？' }).fill('雞腿便當９０元')
    await phone.getByRole('button', { name: '新增' }).click()
    await expect(phone.getByRole('region', { name: '近期支出' })).toContainText('飲食')
    await expect.poll(() => server.entries('item')).toEqual([{ item: 'chicken bento' }])
  } finally {
    await other.close()
  }
})
