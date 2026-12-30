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
