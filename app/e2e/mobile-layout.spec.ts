import type { Page } from '@playwright/test'
import { expect, test } from './fixtures'
import { connect, goTo, openApp } from './phone'

test.use({ screenshot: 'only-on-failure', reducedMotion: 'reduce' })

async function expectBottomBar(page: Page, inset = 0) {
  const tabs = page.getByRole('tablist')
  await expect(tabs.getByRole('tab')).toHaveCount(3)
  await expect.poll(() => tabs.evaluate((bar) => {
    const { left, right, top, bottom } = bar.getBoundingClientRect()
    const scroll = document.querySelector('.app-scroll')!.getBoundingClientRect()
    const buttons = Array.from(bar.querySelectorAll('button'))
    return {
      left,
      right: innerWidth - right,
      bottom: innerHeight - bottom,
      contentGap: top - scroll.bottom,
      coversEdge: bar.contains(document.elementFromPoint(innerWidth / 2, innerHeight - 1)),
      buttonInsets: buttons.map((button) => bottom - button.getBoundingClientRect().bottom),
    }
  })).toEqual({
    left: 0, right: 0, bottom: 0, contentGap: 0, coversEdge: true,
    buttonInsets: [inset, inset, inset],
  })
}

test('tabs meet the bottom edge as the viewport grows, shrinks and scrolls', async ({
  page, server, viewport, screen, browserName,
}) => {
  await openApp(page)
  await connect(page, server)
  await expectBottomBar(page)

  // Keep manifest free of a static theme_color so installed Android PWAs do not lock the
  // bottom navigation bar to white in dark mode.
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestHref).toBeTruthy()
  const manifestRes = await page.request.get(new URL(manifestHref!, page.url()).toString())
  expect(manifestRes.ok()).toBe(true)
  expect(await manifestRes.json()).not.toHaveProperty('theme_color')
  await expect(page.locator('meta[name="color-scheme"]')).toHaveAttribute('content', 'light dark')

  // Model browser controls taking up space, then retracting before the document catches up.
  const { width, height } = viewport!
  await page.setViewportSize({ width, height: height - 80 })
  await expectBottomBar(page)
  await page.evaluate(() => { document.documentElement.style.height = `${innerHeight}px` })
  await page.setViewportSize(screen ?? viewport!)
  await expectBottomBar(page)
  await page.evaluate(() => { document.documentElement.style.removeProperty('height') })

  await goTo(page, 'Summary')
  await expectBottomBar(page)
  await goTo(page, 'Settings')
  await page.setViewportSize(viewport!)
  const scrolled = await page.locator('.app-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight
    return el.scrollTop
  })
  expect(scrolled).toBeGreaterThan(0)
  await expectBottomBar(page)

  // Reproduce the viewport geometry measured on Android 16. Chrome drew behind the
  // gesture handle, while standalone Android reserved that space outside the page.
  if (browserName === 'chromium' && screen) {
    const session = await page.context().newCDPSession(page)
    await goTo(page, 'Entries')
    for (const { reserved, bottom } of [
      { reserved: 80, bottom: 24 }, // Status and address bars
      { reserved: 48, bottom: 0 }, // Status and navigation bars
    ]) {
      await page.setViewportSize({ width, height: screen.height - reserved })
      await session.send('Emulation.setSafeAreaInsetsOverride', {
        insets: { top: 0, left: 0, right: 0, bottom },
      })
      await expectBottomBar(page, bottom)
    }
  }
})
