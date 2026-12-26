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
        const edges = await page.locator('header, .lid, .tabs').evaluateAll((elements) =>
          elements.map((element) => {
            const { left, right } = element.getBoundingClientRect()
            return [left, document.documentElement.clientWidth - right]
          }),
        )
        expect(edges).toEqual([[0, 0], [0, 0], [0, 0]])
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

test('only the four outside corners of the entry form have the larger radius', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  const compartments = page.locator('.entry-box > *')
  await expect(compartments).toHaveCount(4)
  const corners = await compartments.evaluateAll((cells) =>
    cells.map((cell) => {
      const style = getComputedStyle(cell)
      return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius]
    }),
  )
  expect(corners).toEqual([
    ['18px', '5px', '5px', '5px'],
    ['5px', '18px', '5px', '5px'],
    ['5px', '5px', '5px', '18px'],
    ['5px', '5px', '18px', '5px'],
  ])
})

test('payment highlights keep their rounded corners inside the entry form', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  const payment = page.getByRole('group', { name: 'Payment' })
  const indicator = payment.locator('.chips-indicator')
  // Cash bottom-left follows the 18px corner (14px); outer 5px corners soften to 4px with 5px dividers.
  const expected: Record<string, string> = {
    Cash: '4px 5px 5px 14px',
    Card: '5px',
    COD: '5px 4px 4px 5px',
  }
  for (const method of ['Cash', 'Card', 'COD']) {
    await payment.getByRole('radio', { name: method }).check()
    const corners = expected[method]
    await expect(payment.locator('input:checked + span')).toHaveCSS('border-radius', corners)
    await expect(indicator).toHaveCSS('clip-path', new RegExp(`round ${corners}\\)$`))
  }
})

test('payment selection follows keyboard input and stays still with reduced motion', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  const payment = page.getByRole('group', { name: 'Payment' })
  await payment.getByRole('radio', { name: 'Cash' }).check()
  await page.keyboard.press('ArrowRight')
  await expect(payment.getByRole('radio', { name: 'Card' })).toBeChecked()
  const indicator = payment.locator('.chips-indicator')
  await expect(indicator).toHaveCSS('transition-duration', '0s')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await payment.getByRole('radio', { name: 'COD' }).check()
  await expect(indicator).toHaveAttribute('data-method', 'cod')
  await expect(indicator).toHaveCSS('transition-duration', '0s')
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
  await expect(total).toHaveText('30')
  expect(await corners()).toEqual(['16px'])
  const top = await chartTop()
  await page.getByRole('button', { name: 'Previous month' }).click()
  await expect(total).toHaveText('0')
  await expect(page.locator('.empty')).toBeVisible()
  expect(await chartTop()).toBe(top)
  // The left tile spans two outside corners. Only the top and bottom right tiles own one each.
  expect(await corners()).toEqual(['16px 5px 5px 16px', '5px 16px 5px 5px', '5px', '5px 5px 16px'])
  await page.getByRole('button', { name: 'Next month' }).click()
  await expect(total).toHaveText('30')
  expect(await chartTop()).toBe(top)
})
