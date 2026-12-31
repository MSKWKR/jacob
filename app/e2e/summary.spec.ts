import { expect, test } from './fixtures'
import { add, connect, deleteRow, goTo, openApp, row, today } from './phone'

test('summary totals match the server', async ({ page, server }) => {
  const amount = new Intl.NumberFormat('en', { maximumFractionDigits: 2 })
  const month = today().slice(0, 7)
  await openApp(page)
  await connect(page, server)

  await add(page, 'chicken bento 90')
  await add(page, 'egg bento 0.1')
  await add(page, 'tofu bento 0.2')
  await add(page, 'NT$1,200 shoes')
  await add(page, 'mystery thing 50')
  // The fake classifier fails on this one, so it stays uncategorized.
  await add(page, 'fail thing 12.5')
  await add(page, 'typo 999')
  await expect(row(page, /typo NT\$999 Shopping/)).toBeVisible()
  await deleteRow(page, /typo/)
  // Another month, which must not be counted.
  await page.getByLabel('Date', { exact: true }).fill('2025-01-31')
  await add(page, 'old socks 40')

  await expect
    .poll(async () => {
      const entries = await server.entries('category', 'deleted')
      return entries.map((e) => [e.category, e.deleted])
    })
    .toEqual([
      ['Food', 0],
      ['Food', 0],
      ['Food', 0],
      ['Shopping', 0],
      ['Other', 0],
      [null, 0],
      ['Shopping', 1],
      ['Shopping', 0],
    ])
  const summary = await server.summary(month)
  expect(summary).toMatchObject({ total: 1352.8, count: 6 })

  await goTo(page, 'Summary')
  const panel = page.getByRole('tabpanel')
  await expect(panel.getByText('Total, 6 entries')).toBeVisible()
  await expect(panel.getByText(`NT$${amount.format(summary.total)}`, { exact: true })).toBeVisible()
  await expect(panel.getByRole('listitem')).toHaveText(
    summary.by_category.map(
      (group) =>
        new RegExp(
          `^${group.category ?? 'Uncategorized'}\\s*${group.count} entr(?:y|ies)\\s*<?\\d+%\\s*NT\\$${amount.format(group.total).replace('.', '\\.')}$`,
        ),
    ),
  )
})

test('summary stacks the total and shows category icons when compartments have room', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'chicken bento 90')
  await goTo(page, 'Summary')

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    const positions = await page.locator('.total > span').evaluateAll((spans) =>
      spans.map((span) => {
        const { top, bottom } = span.getBoundingClientRect()
        return { top, bottom }
      }),
    )
    expect(positions[0].bottom).toBeLessThanOrEqual(positions[1].top)
  }

  const compartment = page.locator('.compartment[data-key="Food"]')
  const icon = compartment.locator('.icon')
  await expect(icon).toBeVisible()
  const portion = compartment.locator('.portion')
  const resize = (width: number, height: number) =>
    compartment.evaluate((element, size) => {
      Object.assign(element.style, { width: `${size.width}px`, height: `${size.height}px` })
    }, { width, height })

  await resize(30, 30)
  await expect(icon).toBeHidden()
  await resize(48, 48)
  await expect(icon).toBeVisible()
  await expect(portion).toBeHidden()

  for (const [width, height] of [[70, 80], [160, 100], [200, 300]]) {
    await resize(width, height)
    const symbol = (await icon.boundingBox())!
    const share = (await portion.boundingBox())!
    expect(symbol.x + symbol.width / 2).toBeCloseTo(share.x + share.width / 2, 0)
    expect(share.y - symbol.y - symbol.height).toBeCloseTo(5, 0)
  }
})

test('the spending card shows offline today, daily average, and previous-month pace', async ({ page, context, server }) => {
  await openApp(page)
  await connect(page, server)
  await context.setOffline(true)

  const current = today()
  const [year, month, day] = current.split('-').map(Number)
  const prevYear = month === 1 ? year - 1 : year
  const prevMonthNum = month === 1 ? 12 : month - 1
  const prevMonth = `${prevYear}-${String(prevMonthNum).padStart(2, '0')}`
  const prevDays = new Date(prevYear, prevMonthNum, 0).getDate()
  const prevName = new Intl.DateTimeFormat('en', { month: 'short' })
    .format(new Date(prevYear, prevMonthNum - 1, 1))

  const card = page.locator('.spending-card')
  const statValue = (label: string) => card.locator('dt', { hasText: label }).locator('+ dd')

  await expect(card.locator('.spent')).toHaveText('NT$0')
  await expect(statValue('Today')).toHaveText('NT$0')
  await expect(statValue('Daily avg')).toHaveText('NT$0')
  await expect(statValue(prevName)).toHaveText('—')

  // Seed previous month's baseline on the 1st (always within the matching period).
  await page.getByLabel('Date', { exact: true }).fill(`${prevMonth}-01`)
  await add(page, 'Last month lunch 200')
  if (day < prevDays) {
    // Later in the previous month must not be counted in the same-period pace.
    await page.getByLabel('Date', { exact: true }).fill(`${prevMonth}-${String(prevDays).padStart(2, '0')}`)
    await add(page, 'Last month end 500')
  }

  await page.getByLabel('Date', { exact: true }).fill(current)
  await add(page, 'Coffee 100')

  const avg = 100 / day >= 10 ? Math.round(100 / day) : Math.round((100 / day) * 100) / 100
  const formattedAvg = new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(avg)
  await expect(card.locator('.spent')).toHaveText('NT$100')
  await expect(statValue('Today')).toHaveText('NT$100')
  await expect(statValue('Daily avg')).toHaveText(`NT$${formattedAvg}`)
  await expect(statValue(prevName)).toHaveText('50%')
  await expect(statValue(prevName)).toHaveAttribute('data-direction', 'down')

  await add(page, 'Dinner 300')
  await expect(card.locator('.spent')).toHaveText('NT$400')
  await expect(statValue('Today')).toHaveText('NT$400')
  await expect(statValue(prevName)).toHaveText('100%')
  await expect(statValue(prevName)).toHaveAttribute('data-direction', 'up')

  await deleteRow(page, /Dinner/)
  await expect(card.locator('.spent')).toHaveText('NT$100')
  await expect(statValue('Today')).toHaveText('NT$100')
  await expect(statValue(prevName)).toHaveText('50%')
  await expect(statValue(prevName)).toHaveAttribute('data-direction', 'down')

  await card.getByRole('button', { name: 'View summary' }).click()
  await expect(page.locator('.total .num')).toHaveText('NT$100')
})

test('summary month heading opens a month and year picker to jump further back', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)

  const current = today()
  const currentYear = Number(current.slice(0, 4))
  const currentMonthNum = Number(current.slice(5, 7))
  const twoYearsAgo = currentYear - 2
  const fourteenYearsAgo = currentYear - 14
  const formatLong = (year: number, monthNum: number) =>
    new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(
      new Date(year, monthNum - 1, 1),
    )

  await add(page, 'Current lunch 150')
  await page.getByLabel('Date', { exact: true }).fill(`${twoYearsAgo}-03-15`)
  await add(page, 'Past dinner 420')
  await page.getByLabel('Date', { exact: true }).fill(`${fourteenYearsAgo}-11-10`)
  await add(page, 'Archive ticket 880')

  await goTo(page, 'Summary')
  const trigger = page.locator('.month-trigger')
  await expect(trigger).toContainText(formatLong(currentYear, currentMonthNum))
  await expect(page.locator('.total .num')).toHaveText('NT$150')

  // Open picker and verify future months and Next year are disabled at the latest year.
  await trigger.click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('heading', { name: 'Select month' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Next year' })).toBeDisabled()
  if (currentMonthNum < 12) {
    await expect(
      dialog.getByRole('button', { name: formatLong(currentYear, currentMonthNum + 1) }),
    ).toBeDisabled()
  }

  // Switch to the year grid, jump 2 years back, and pick March (sheet stays open until Done).
  await dialog.locator('.month-picker-year').click()
  await expect(dialog.getByRole('heading', { name: 'Select year' })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'This month' })).toBeHidden()
  await dialog.getByRole('button', { name: String(twoYearsAgo), exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Select month' })).toBeVisible()
  const marchCell = dialog.getByRole('button', { name: formatLong(twoYearsAgo, 3) })
  await marchCell.click()
  await expect(dialog).toBeVisible()
  await expect(marchCell).toHaveAttribute('aria-pressed', 'true')
  await dialog.getByRole('button', { name: 'Done' }).click()

  await expect(dialog).toBeHidden()
  await expect(trigger).toContainText(formatLong(twoYearsAgo, 3))
  await expect(page.locator('.total .num')).toHaveText('NT$420')

  // Re-open, page to earlier years, and jump 14 years back to November.
  await trigger.click()
  await expect(dialog).toBeVisible()
  await dialog.locator('.month-picker-year').click()
  await dialog.getByRole('button', { name: 'Earlier years' }).click()
  await dialog.getByRole('button', { name: String(fourteenYearsAgo), exact: true }).click()
  await dialog.getByRole('button', { name: formatLong(fourteenYearsAgo, 11) }).click()
  await dialog.getByRole('button', { name: 'Done' }).click()

  await expect(dialog).toBeHidden()
  await expect(trigger).toContainText(formatLong(fourteenYearsAgo, 11))
  await expect(page.locator('.total .num')).toHaveText('NT$880')

  // Use the "This month" shortcut to return immediately to the current month, then close.
  await trigger.click()
  await expect(dialog).toBeVisible()
  await dialog.getByRole('button', { name: 'This month' }).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('.month-picker-year')).toContainText(String(currentYear))
  await dialog.getByRole('button', { name: 'Done' }).click()
  await expect(dialog).toBeHidden()
  await expect(trigger).toContainText(formatLong(currentYear, currentMonthNum))
  await expect(page.locator('.total .num')).toHaveText('NT$150')
})
