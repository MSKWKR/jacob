import { expect, test } from './fixtures'
import { add, connect, goTo, openApp, openEntry } from './phone'

test.describe('desktop scrollbar layout', () => {
  // Mobile emulation uses overlay scrollbars and can mask an empty gutter.
  test.use({ isMobile: false, hasTouch: false })

  test('the banner and tab bar reach both edges on short and tall pages', async ({ page, server }) => {
    await openApp(page)
    await connect(page, server)
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 800 })
      for (const tab of ['Entries', 'Settings', 'Summary'] as const) {
        await goTo(page, tab)
        const selector = width <= 880 ? 'header, .tabs' : 'header'
        const edges = await page.locator(selector).evaluateAll((elements) =>
          elements.map((element) => {
            const { left, right } = element.getBoundingClientRect()
            return [left, document.documentElement.clientWidth - right]
          }),
        )
        expect(edges).toEqual(width <= 880 ? [[0, 0], [0, 0]] : [[0, 0]])
      }
    }
  })
})

test('the edit date picker aligns with the other three fields on narrow screens', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'Tea 90')
  const dialog = await openEntry(page, /Tea/)
  await dialog.getByLabel('Date', { exact: true }).fill('2024-09-30')
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 460 })
    const aligned = await dialog.locator('form').evaluate((form) => {
      const bounds = form.getBoundingClientRect()
      return Array.from(form.querySelectorAll('.field input, .field select'), (field) => {
        const box = field.getBoundingClientRect()
        return [box.left - bounds.left, bounds.right - box.right]
      })
    })
    expect(aligned).toEqual([[0, 0], [0, 0], [0, 0], [0, 0]])
  }
})

test('mobile hides the category breakdown on Entries while desktop shows it', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'tea 30')

  const breakdown = page.locator('.breakdown')
  await expect(breakdown).toBeHidden()

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(breakdown).toBeVisible()
})

test('touching an entry hides both adjacent dividers until the press is cancelled', async ({ page, server }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await openApp(page)
  await connect(page, server)
  for (const item of ['Tea', 'Coffee', 'Milk']) await add(page, `${item} 30`)
  await expect(page.locator('li[data-added]')).toHaveCount(0)

  const middle = page.locator('.entry-row').nth(1)
  await middle.scrollIntoViewIfNeeded()
  const point = await middle.evaluate((row) => {
    const box = row.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  })
  const dividers = page.locator('.day li + li')
  const colors = () => dividers.evaluateAll((rows) => rows.map((row) => getComputedStyle(row).borderTopColor))
  const transparent = 'rgba(0, 0, 0, 0)'
  // The first divider can still be fading back in after the save highlight.
  const line = await dividers.last().evaluate((row) => getComputedStyle(row).borderTopColor)
  expect(line).not.toBe(transparent)
  await expect.poll(colors).toEqual([line, line])

  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] })
  await expect.poll(colors).toEqual([transparent, transparent])
  await expect(middle).not.toHaveCSS('background-color', transparent)
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await expect.poll(colors).toEqual([line, line])
  await expect(middle).toHaveCSS('background-color', transparent)
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('entries page paginates with Show more', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  for (let index = 0; index < 21; index++) await add(page, `Tea ${index} 30`)

  await expect(page.locator('.entry-row')).toHaveCount(20)
  const more = page.getByRole('button', { name: 'Show more', exact: true })
  await expect(more).toBeVisible()
  await more.click()
  await expect(page.locator('.entry-row')).toHaveCount(21)
  await expect(more).toBeHidden()
})

test('payment selection follows keyboard input', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  const payment = page.getByRole('group', { name: 'Payment' })
  await payment.getByRole('radio', { name: 'Cash' }).check()
  await page.keyboard.press('ArrowRight')
  await expect(payment.getByRole('radio', { name: 'Card' })).toBeChecked()
  await page.keyboard.press('ArrowRight')
  await expect(payment.getByRole('radio', { name: 'COD' })).toBeChecked()
})

test('an empty month keeps the chart aligned with a populated month', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'tea 30')
  await goTo(page, 'Summary')
  const total = page.locator('.total .num')
  const chartTop = () => page.locator('.lunchbox').evaluate((box) => box.getBoundingClientRect().top)
  const corners = () => page.locator('.filling').evaluateAll((tiles) =>
    tiles.map((tile) => getComputedStyle(tile).borderRadius),
  )
  await expect(total).toHaveText('NT$30')
  expect(await corners()).toEqual(['22px'])
  const top = await chartTop()
  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(total).toHaveText('NT$0')
  await expect(page.locator('.empty')).toBeVisible()
  expect(await chartTop()).toBe(top)
  // The left tile spans two outside corners. Only the top and bottom right tiles own one each.
  expect(await corners()).toEqual(['22px 8px 8px 22px', '8px 22px 8px 8px', '8px', '8px 8px 22px'])
  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(total).toHaveText('NT$30')
  expect(await chartTop()).toBe(top)
})
