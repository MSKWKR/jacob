import { expect, test } from './fixtures'
import {
  add,
  connect,
  deleteRow,
  goTo,
  openApp,
  openEntry,
  row,
  signInAs,
  today,
} from './phone'

test.beforeEach(async ({ page }) => {
  await openApp(page)
})

test('classifies a new entry once signed in', async ({ page, server }) => {
  await connect(page, server)
  await page.getByRole('group', { name: 'Payment' }).getByRole('radio', { name: 'Cash' }).check()

  await add(page, 'chicken bento 90')

  await expect(row(page, /chicken bento NT\$90 Food Cash/)).toBeVisible()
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

test('a filtered item can be categorized manually', async ({ page, server }) => {
  await connect(page, server)
  await add(page, 'example.com 50')
  await expect(row(page, /example.com NT\$50 Choose category/)).toBeVisible()
  await expect.poll(() => server.entries('category', 'status')).toEqual([
    { category: null, status: 'needs_review' },
  ])
  const dialog = await openEntry(page, /example.com/)
  await dialog.getByLabel('Category').selectOption('Shopping')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(row(page, /example.com NT\$50 Shopping/)).toBeVisible()
})

test('classifies a Chinese item typed without spaces', async ({ page, server }) => {
  await connect(page, server)

  await add(page, '雞腿便當90')

  await expect(row(page, /雞腿便當 NT\$90 Food/)).toBeVisible()
  await expect
    .poll(() => server.entries('item', 'amount', 'category'))
    .toEqual([{ item: '雞腿便當', amount: 90, category: 'Food' }])
})

test('an edited category is remembered, also offline', async ({ page, context, server }) => {
  await connect(page, server)
  await add(page, 'mystery thing 50')

  await expect(page.getByRole('heading', { name: 'Needs review' })).toHaveCount(0)
  await expect(row(page, /mystery thing NT\$50 Other/)).toBeVisible()
  const dialog = await openEntry(page, /mystery thing/)
  const select = dialog.getByLabel('Category')
  await expect(select).toHaveValue('Other')
  await select.selectOption('Education')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect(row(page, /mystery thing NT\$50 Education/)).toBeVisible()
  await expect
    .poll(async () => (await server.rows()).item_mappings)
    .toMatchObject([{ item: 'mystery thing', category: 'Education', source: 'user' }])

  await context.setOffline(true)
  await add(page, 'mystery thing 60')
  await expect(row(page, /mystery thing NT\$60 Education/)).toBeVisible()
})

test('edits and deletes reach the server', async ({ page, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await expect(row(page, /chicken bento NT\$90 Food/)).toBeVisible()
  await expect.poll(() => server.entries('category')).toEqual([{ category: 'Food' }])

  const dialog = await openEntry(page, /chicken bento/)
  await dialog.getByLabel('Item').fill('pork bento')
  await dialog.getByLabel('Amount').fill('105.5')
  await dialog.getByLabel('Category').selectOption('Clothes')
  await dialog.getByLabel('Date', { exact: true }).fill('2026-01-15')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()

  await expect(row(page, /pork bento NT\$105\.5 Clothes/)).toBeVisible()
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
  await expect(row(page, /mystery thing NT\$50 Other/)).toBeVisible()
  const dialog = await openEntry(page, /mystery thing/)
  await dialog.getByLabel('Category').selectOption('Education')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(row(page, /typo NT\$1 Shopping/)).toBeVisible()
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
  await server.firebase.attach(fresh)
  const phone = await fresh.newPage()
  await openApp(phone)
  await expect(phone.getByRole('heading', { name: 'Sign in' })).toBeVisible()
  await connect(phone, server)

  await expect(row(phone, /chicken bento NT\$90 Food/)).toBeVisible()
  await expect(row(phone, /mystery thing NT\$50 Education/)).toBeVisible()
  await expect(row(phone, /typo/)).toHaveCount(0)
  expect(await server.rows()).toEqual(before)
  // The item mappings came back too.
  await fresh.setOffline(true)
  await add(phone, 'mystery thing 70')
  await expect(row(phone, /mystery thing NT\$70 Education/)).toBeVisible()
  await fresh.close()
})

test('a server that lost its database is refilled by the phone', async ({ page, server }) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await add(page, 'mystery thing 50')
  await add(page, 'typo 1')
  await expect(row(page, /mystery thing NT\$50 Other/)).toBeVisible()
  await expect(row(page, /typo NT\$1 Shopping/)).toBeVisible()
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
  await expect(row(page, /chicken bento NT\$90 Pending category/)).toBeVisible()

  await server.start()
  // The app retries when the phone comes back online.
  await context.setOffline(true)
  await context.setOffline(false)

  await expect(row(page, /chicken bento NT\$90 Food/)).toBeVisible()
  await expect(status).toHaveText('Synced')
  await expect
    .poll(() => server.entries('item', 'category', 'status'))
    .toEqual([{ item: 'chicken bento', category: 'Food', status: 'ok' }])
})

test('sign up requires email verification before unlocking the ledger', async ({ page, server }) => {
  await page.getByRole('button', { name: 'Create account', exact: true }).click()
  await page.getByLabel('Email', { exact: true }).fill('carol@example.com')
  await page.getByLabel('Password', { exact: true }).fill('secret123')
  await page.getByRole('button', { name: 'Create account', exact: true }).click()

  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()
  expect(server.firebase.sentEmails).toContainEqual({
    type: 'VERIFY_EMAIL',
    email: 'carol@example.com',
  })

  await page.getByRole('button', { name: 'I verified my email', exact: true }).click()
  await expect(page.getByText(/Your email is not verified yet/)).toBeVisible()

  server.firebase.verifyEmail('carol@example.com')
  await page.getByRole('button', { name: 'I verified my email', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Entries' })).toBeVisible()
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
})

test('shows an error for wrong password and supports password reset', async ({ page, server }) => {
  await signInAs(page, server.email, 'wrong-password')
  await expect(page.getByRole('alert')).toHaveText('Incorrect email or password.')
  await expect(page.getByRole('tablist')).toHaveCount(0)

  await page.getByRole('button', { name: 'Forgot password?', exact: true }).click()
  await page.getByRole('button', { name: 'Send reset email', exact: true }).click()
  await expect(page.getByText(/Password reset email sent/)).toBeVisible()
  expect(server.firebase.sentEmails).toContainEqual({
    type: 'PASSWORD_RESET',
    email: server.email,
  })
})

test('isolates ledgers between accounts and clears local data on sign out', async ({
  page,
  browser,
  server,
}) => {
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await expect(row(page, /chicken bento NT\$90 Food/)).toBeVisible()

  const other = await browser.newContext({ locale: 'zh-TW' })
  await server.firebase.attach(other)
  try {
    const phone = await other.newPage()
    await openApp(phone)
    await phone.getByLabel('電子郵件', { exact: true }).fill(server.otherEmail)
    await phone.getByLabel('密碼', { exact: true }).fill(server.otherPassword)
    await phone.getByRole('button', { name: '登入', exact: true }).click()
    await expect(phone.getByRole('tab', { name: '記帳' })).toBeVisible()
    await expect(phone.getByText('chicken bento')).toHaveCount(0)
    await phone.getByRole('textbox', { name: '新增支出' }).fill('雞腿便當９０元')
    await phone.getByRole('button', { name: '新增' }).click()
    const recentList = phone.getByRole('region', { name: '近期支出' })
    await expect(recentList).toContainText('飲食')

    // Editing a category in Traditional Chinese keeps the canonical value and icon.
    await recentList.getByRole('button', { name: /雞腿便當/ }).click()
    const zhDialog = phone.getByRole('dialog', { name: '編輯支出' })
    const zhSelect = zhDialog.getByLabel('類別')
    await expect(zhSelect).toHaveValue('Food')
    await zhSelect.selectOption('Transportation')
    await zhDialog.getByRole('button', { name: '儲存' }).click()
    await expect(zhDialog).toBeHidden()
    const updatedRow = recentList.getByRole('button', { name: /雞腿便當.*交通/ })
    await expect(updatedRow).toBeVisible()
    await expect(updatedRow.locator('.tile svg.icon')).toBeVisible()
    await expect(updatedRow.locator('.tile .initial')).toHaveCount(0)

    await expect.poll(() => server.entries('item')).toEqual([{ item: 'chicken bento' }])
  } finally {
    await other.close()
  }

  await goTo(page, 'Settings')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await page.getByRole('button', { name: 'Yes, sign out', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible()
})
