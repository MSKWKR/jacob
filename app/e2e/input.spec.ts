import type { Locator, Page } from '@playwright/test'
import { writeFile } from 'node:fs/promises'
import { expect, test } from './fixtures'
import { add, connect, goTo, openApp, openEntry, row } from './phone'

async function checkImeEnter(field: Locator) {
  const prevented = await field.evaluate((input) =>
    [{ isComposing: true }, { keyCode: 229 }, {}].map((init) =>
      !input.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Enter', bubbles: true, cancelable: true, ...init,
      })),
    ),
  )
  expect(prevented).toEqual([true, true, false])
}

async function holdWriteLock(page: Page) {
  // Hold a real IndexedDB write lock until we have checked the pending UI.
  await page.evaluate(() => new Promise<void>((resolve, reject) => {
    const open = indexedDB.open('jacob-private-ledger')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const transaction = db.transaction('entries', 'readwrite')
      const store = transaction.objectStore('entries')
      let held = true
      document.addEventListener('release-write', () => { held = false }, { once: true })
      function read() {
        if (held) store.get('hold').onsuccess = read
      }
      read()
      db.close()
      resolve()
    }
  }))
  return () => page.evaluate(() => document.dispatchEvent(new Event('release-write')))
}

test('composition Enter does not submit auth or expense fields', async ({ page, server }) => {
  await openApp(page)
  await checkImeEnter(page.getByLabel('Email', { exact: true }))
  await connect(page, server)
  await checkImeEnter(page.getByRole('textbox', { name: 'New entry' }))
  await add(page, 'Tea 45')
  const dialog = await openEntry(page, /Tea/)
  const amount = dialog.getByLabel('Amount', { exact: true })
  await amount.fill('９０')
  await checkImeEnter(amount)
  await amount.press('Enter')
  await expect(dialog).toBeHidden()
  await expect(row(page, /Tea NT\$90/)).toBeVisible()
})

test('shows a pending save, ignores repeat submits and reveals the saved row', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 460 })
  await openApp(page)
  await connect(page, server)
  const draft = page.getByRole('textbox', { name: 'New entry' })
  await draft.fill('Tea 45')

  const releaseAdd = await holdWriteLock(page)
  await page.getByRole('button', { name: 'Add entry', exact: true }).tap()
  await expect(page.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await draft.evaluate((input: HTMLInputElement) => {
    // Simulate a late composition update and another submit while the write waits.
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
    setter.call(input, 'Tea 45 ')
    input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
    input.form!.requestSubmit()
  })
  await expect(row(page, /Tea/)).toHaveCount(0)
  await releaseAdd()
  await expect(draft).toHaveValue('')
  await expect(page.locator('li[data-added]')).toContainText('Tea')
  await expect(row(page, /Tea/)).toBeInViewport({ ratio: 1 })
  await expect(page.locator('li[data-added]')).toHaveCount(0)
  await expect(row(page, /Tea/)).toHaveCount(1)
  // Intentionally entering the same expense again should still work.
  await add(page, 'Tea 45')
  await expect(row(page, /Tea/)).toHaveCount(2)
})

test('shows pending state when saving or deleting in the edit sheet', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'Tea 45')

  let dialog = await openEntry(page, /Tea/)
  await dialog.getByLabel('Amount', { exact: true }).fill('60')
  const releaseSave = await holdWriteLock(page)
  await dialog.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Saving…' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeDisabled()
  await releaseSave()
  await expect(dialog).toBeHidden()
  await expect(row(page, /Tea NT\$60/)).toBeVisible()

  dialog = await openEntry(page, /Tea/)
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click()
  const releaseDelete = await holdWriteLock(page)
  await dialog.getByRole('button', { name: 'Yes, delete', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Deleting…' })).toBeDisabled()
  await expect(dialog.getByRole('button', { name: 'Keep', exact: true })).toBeDisabled()
  await releaseDelete()
  await expect(dialog).toBeHidden()
  await expect(row(page, /Tea/)).toHaveCount(0)
})

test('centers a saved entry as far as the available scroll range allows', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 540 })
  await openApp(page)
  await connect(page, server)
  const area = page.locator('.app-scroll')
  await add(page, 'First 30')
  await expect(row(page, /First/)).toBeInViewport({ ratio: 1 })
  await expect.poll(() => area.evaluate((el) =>
    Math.abs(el.scrollHeight - el.clientHeight - el.scrollTop),
  )).toBeLessThan(1)

  for (let i = 0; i < 4; i++) await add(page, `Tea ${i} 30`)
  await add(page, 'Coffee 75')
  await expect.poll(() => row(page, /Coffee/).evaluate((button) => {
    const view = button.closest('.app-scroll')!.getBoundingClientRect()
    const item = button.getBoundingClientRect()
    return Math.abs((item.top + item.bottom - view.top - view.bottom) / 2)
  })).toBeLessThan(1)
})

test('failed saves keep the draft, and reduced motion still reveals a backdated entry', async ({ page, server }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 460 })
  await openApp(page)
  await connect(page, server)
  await add(page, 'Tea 45')
  const draft = page.getByRole('textbox', { name: 'New entry' })
  const invalid = 'x'.repeat(501) + ' 30'
  await draft.fill(invalid)
  await draft.press('Enter')
  await expect(page.getByRole('alert')).toContainText('at most 500')
  await expect(draft).toHaveValue(invalid)
  await page.getByLabel('Date', { exact: true }).fill('2020-09-30')
  await add(page, 'Cake 30')
  const added = page.locator('li[data-added]')
  await expect(added).toContainText('Cake')
  await expect(added).toBeInViewport({ ratio: 1 })
  await expect(added).toHaveCSS('transform', 'none')
  await expect(page.locator('#entry-preview')).toHaveText('Added Cake, 30')
})

test('a filtered-out save is confirmed without clearing the search or replaying the cue', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await page.getByRole('button', { name: 'Search entries' }).click()
  const search = page.getByRole('searchbox')
  await search.fill('Coffee')
  await add(page, 'Tea 45')
  await expect(page.locator('#entry-preview')).toHaveText('Added Tea, 45')
  await expect(search).toHaveValue('Coffee')
  await expect(page.getByText('No matching entries.')).toBeVisible()
  await page.getByRole('button', { name: 'Close search' }).click()
  await expect(row(page, /Tea/)).toHaveCount(1)
  await expect(page.locator('li[data-added]')).toHaveCount(0)
})

test('unmounting during photo resizing leaves no preview URL', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)
  await page.evaluate(() => {
    const create = URL.createObjectURL
    const revoke = URL.revokeObjectURL
    const active = new Set<string>()
    URL.createObjectURL = (blob) => {
      const url = create(blob)
      active.add(url)
      return url
    }
    URL.revokeObjectURL = (url) => {
      active.delete(url)
      revoke(url)
    }
    const encode = HTMLCanvasElement.prototype.toBlob
    HTMLCanvasElement.prototype.toBlob = function (callback) {
      encode.call(this, (blob) => {
        document.body.dataset.encoding = 'paused'
        document.addEventListener('resume-encoding', () => {
          callback(blob)
          setTimeout(() => { document.body.dataset.urls = String(active.size) }, 0)
        }, { once: true })
      }, 'image/jpeg')
    }
  })
  const data = await page.evaluate(() => document.createElement('canvas').toDataURL().split(',')[1])
  await page.getByLabel('Take photo', { exact: true }).setInputFiles({
    name: 'test.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
  })
  await expect(page.locator('body')).toHaveAttribute('data-encoding', 'paused')
  // Navigate programmatically because the modal blocks pointer clicks on the tab bar.
  await page.locator('#tab-summary').evaluate((tab: HTMLElement) => tab.click())
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.evaluate(() => document.dispatchEvent(new Event('resume-encoding')))
  await expect(page.locator('body')).toHaveAttribute('data-urls', '0')
})

test('keeps the entry controls within the page with a long date and larger text', async ({ page, server }) => {
  await page.setViewportSize({ width: 440, height: 956 })
  await openApp(page)
  await connect(page, server)
  await page.evaluate(() => { document.documentElement.style.fontSize = '40px' })
  await page.getByLabel('Date', { exact: true }).fill('2020-09-30')

  const bounds = await page.locator('.entry-box').evaluate((box) => ({
    pageWidth: document.documentElement.clientWidth,
    scrollWidth: document.scrollingElement!.scrollWidth,
    boxWidth: box.getBoundingClientRect().width,
    inputWidth: box.querySelector('input')!.getBoundingClientRect().width,
  }))
  expect(bounds.scrollWidth).toBe(bounds.pageWidth)
  expect(bounds.inputWidth).toBeGreaterThan(bounds.boxWidth / 2)
})

test('touch pans the edit sheet vertically only and keeps the entries page in place', async ({ page, server }) => {
  await page.setViewportSize({ width: 390, height: 460 })
  await openApp(page)
  await connect(page, server)
  for (let index = 0; index < 8; index++) await add(page, `Tea ${index} 90`)

  // Let the final save finish scrolling and highlighting before measuring the sheet's effect.
  await expect(page.locator('li[data-added]')).toContainText('Tea 7')
  await expect(page.locator('li[data-added]')).toHaveCount(0)
  await row(page, /Tea 7/).evaluate((button) => button.scrollIntoView({ block: 'center' }))
  const scrollArea = page.locator('.app-scroll')
  const headerTop = () => page.locator('header').evaluate((header) => header.getBoundingClientRect().top)
  const scrollTop = () => scrollArea.evaluate((el) => el.scrollTop)
  const originalTop = await headerTop()
  const originalY = await scrollTop()
  expect(originalY).toBeGreaterThan(0)

  const dialog = await openEntry(page, /Tea 7/)
  await expect(scrollArea).toHaveCSS('overflow-y', 'hidden')
  await expect.poll(headerTop).toBeCloseTo(originalTop, 0)

  const session = await page.context().newCDPSession(page)
  async function swipe(x: number, from: number, to: number, endX = x) {
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] })
    for (let step = 1; step <= 8; step++) {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: x + (endX - x) * step / 8, y: from + (to - from) * step / 8 }],
      })
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
    }))
  }

  const bottom = await page.evaluate(() => window.innerHeight)
  await expect(dialog).toHaveCSS('overflow-x', 'hidden')
  await expect(dialog).toHaveCSS('overscroll-behavior-x', 'none')
  await swipe(310, 48, 48, 80)
  expect(await dialog.evaluate((sheet) => sheet.scrollLeft)).toBe(0)

  await swipe(4, bottom - 24, 120)
  expect(await headerTop()).toBeCloseTo(originalTop, 0)

  await swipe(190, 310, 120)
  await expect.poll(() => dialog.evaluate((sheet) => sheet.scrollTop)).toBeGreaterThan(0)
  await dialog.evaluate((sheet) => { sheet.scrollTop = sheet.scrollHeight })
  await swipe(190, 310, 120)
  expect(await headerTop()).toBeCloseTo(originalTop, 0)

  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(scrollTop).toBe(originalY)
  await swipe(4, bottom - 90, 120)
  await expect.poll(scrollTop).toBeGreaterThan(originalY)
})

test('voice fills an editable draft with a spoken price', async ({ page, server }) => {
  await page.addInitScript(() => {
    class Recognition {
      onstart?: () => void
      onresult?: (event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void
      start() {
        this.onstart?.()
        this.onresult?.({ results: [{ 0: { transcript: '雞腿便當九十元。' }, length: 1, isFinal: true }] })
      }
      abort() {}
    }
    Object.defineProperty(window, 'SpeechRecognition', { value: Recognition })
  })
  await openApp(page)
  await connect(page, server)
  await expect(page.getByRole('button', { name: 'Photo', exact: true })).toBeVisible()
  await expect(page.getByText('Your browser may send audio to its speech recognition service.')).toHaveCount(0)
  await page.getByRole('button', { name: 'Voice', exact: true }).click()
  const draft = page.getByRole('textbox', { name: 'New entry' })
  await expect(draft).toHaveValue('雞腿便當 90')
  await expect(row(page, /雞腿便當/)).toHaveCount(0)
  await draft.fill('雞腿便當 95')
  await page.getByRole('button', { name: 'Add entry', exact: true }).click()
  await expect(row(page, /雞腿便當 NT\$95/)).toBeVisible()
})

test('photo identifies an item, lets the user enter the amount, and Jev categorizes it without saving the photo', async ({
  page,
  server,
}) => {
  await openApp(page)
  await connect(page, server)

  // Generate a tiny real PNG in the browser so shrinkPhoto encodes it to JPEG via canvas.
  const pngBase64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 40
    canvas.height = 30
    const ctx = canvas.getContext('2d')!
    ctx.fillStyle = '#ffc42e'
    ctx.fillRect(0, 0, 40, 30)
    return canvas.toDataURL('image/png').split(',')[1]!
  })

  await page.getByLabel('Take photo', { exact: true }).setInputFiles({
    name: 'bento.png',
    mimeType: 'image/png',
    buffer: Buffer.from(pngBase64, 'base64'),
  })

  const dialog = page.getByRole('dialog', { name: 'Add from photo' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/OpenRouter processes photos when enabled/)).toBeVisible()
  await expect(dialog.getByLabel('Item', { exact: true })).toHaveValue('Chicken Bento')
  await checkImeEnter(dialog.getByLabel('Amount', { exact: true }))
  await dialog.getByLabel('Amount', { exact: true }).fill('９０')
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.locator('li[data-added]')).toContainText('Chicken Bento')

  await expect(row(page, /Chicken Bento NT\$90 Food/)).toBeVisible()
  // The app still has to push the classification. A concurrent sync receives 429.
  await expect(page.getByRole('banner').getByRole('status')).toHaveText('Synced')
  expect(await server.entries('item', 'amount', 'category')).toEqual([
    { item: 'Chicken Bento', amount: 90, category: 'Food' },
  ])
})

test('toggles light and dark mode and remembers the choice', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await openApp(page)

  const background = () => page.evaluate(() => getComputedStyle(document.documentElement).backgroundColor)
  await expect.poll(background).toBe('rgb(248, 248, 244)')

  await page.getByRole('button', { name: 'Switch to dark mode', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(background).toBe('rgb(16, 26, 24)')
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#1A2925')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await expect.poll(background).toBe('rgb(16, 26, 24)')

  await page.emulateMedia({ colorScheme: 'dark' })
  await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect.poll(background).toBe('rgb(248, 248, 244)')
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', '#FFFFFF')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await expect.poll(background).toBe('rgb(248, 248, 244)')
})

test('color themes persist across modes and use a dropdown on mobile', async ({ page, server }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await openApp(page)
  await connect(page, server)
  await goTo(page, 'Settings')

  const dropdown = page.getByRole('combobox', { name: 'Color theme' })
  const swatches = page.getByRole('radiogroup', { name: 'Color theme' })
  await expect(swatches).toHaveCount(0)
  await expect(dropdown).toHaveValue('default')
  await expect(dropdown.locator('option')).toHaveCount(35)
  await dropdown.selectOption({ label: 'Sunset' })
  await goTo(page, 'Entries')
  const addButton = page.getByRole('button', { name: 'Add entry' })
  await expect(addButton).toHaveCSS('background-color', 'rgb(104, 27, 159)')
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(addButton).toHaveCSS('background-color', 'rgb(255, 214, 10)')
  await page.reload()
  await expect(addButton).toHaveCSS('background-color', 'rgb(255, 214, 10)')
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', /#301c3a/i)

  await goTo(page, 'Settings')
  await expect(dropdown).toHaveValue('sunset')
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(dropdown).toHaveCount(0)
  await expect(swatches.getByRole('radio', { name: 'Sunset' })).toBeChecked()
  const backgrounds = await swatches.locator('span').evaluateAll((items) =>
    items.map((item) => getComputedStyle(item).backgroundImage),
  )
  expect(new Set(backgrounds).size).toBe(35)
  expect(backgrounds).not.toContain('none')
  await swatches.getByRole('radio', { name: 'Graphite' }).check()
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', /#252525/i)
  await swatches.getByRole('radio', { name: 'EVA' }).check()
  await expect(page.locator('meta[name="theme-color"]').first()).toHaveAttribute('content', /#1d1a2f/i)
  await goTo(page, 'Entries')
  const card = page.locator('.spending-card')
  await expect(card).toHaveCSS('background-image', /url\(/)
  await page.reload()
  await expect(card).toHaveCSS('background-image', /url\(/)
  await goTo(page, 'Settings')
  await swatches.getByRole('radio', { name: 'Default' }).check()
  await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(16, 26, 24)')
  await goTo(page, 'Entries')
  await expect(card).toHaveCSS('background-image', /^linear-gradient\(/)
  await expect(card).not.toHaveCSS('background-image', /url\(/)

  // Every special theme card should adapt its palette and ink between light and dark mode.
  for (const id of ['red-wave', 'eva-01', 'gundam', 'night-city', 'metal-gear', 'anya', 'reze']) {
    await page.evaluate((themeId) => {
      document.documentElement.dataset.colorTheme = themeId
      document.documentElement.dataset.theme = 'light'
    }, id)
    const light = await card.evaluate((el) => {
      const style = getComputedStyle(el)
      return { color: style.color, backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage }
    })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    const dark = await card.evaluate((el) => {
      const style = getComputedStyle(el)
      return { color: style.color, backgroundColor: style.backgroundColor, backgroundImage: style.backgroundImage }
    })
    expect(light.color, `${id} card text color should differ between light and dark mode`).not.toBe(dark.color)
    expect(
      light.backgroundColor !== dark.backgroundColor || light.backgroundImage !== dark.backgroundImage,
      `${id} card surface should differ between light and dark mode`,
    ).toBe(true)
  }
})

test('imports a third-party CSV with category/payment mapping and skips duplicates on re-import', async ({
  page,
  server,
}, testInfo) => {
  await openApp(page)
  await connect(page, server)
  await goTo(page, 'Settings')

  const csvPath = testInfo.outputPath('third-party.csv')
  const csvContent = [
    'Old App Export',
    '日期,收支,分類,備註,金額,帳戶',
    '2026/03/01,支出,早餐,豆漿油條,NT$65,現金',
    '2026/03/02,支出,專案支出,文具套組,240,LinePay錢包',
    '2026/03/02,收入,薪資,月薪,50000,銀行',
  ].join('\r\n')
  await writeFile(csvPath, `\uFEFF${csvContent}`, 'utf8')

  await page.getByLabel('Import CSV').setInputFiles(csvPath)
  const dialog = page.getByRole('dialog', { name: 'Import CSV' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('2 ready to import')).toBeVisible()
  await expect(dialog.getByText('1 income or transfer rows')).toBeVisible()

  await dialog.getByLabel('專案支出').selectOption('Education')
  await dialog.getByLabel('LinePay錢包').selectOption('card')
  await dialog.getByRole('button', { name: 'Import 2 entries', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(page.getByText('Imported 2 entries (1 skipped).')).toBeVisible()

  await goTo(page, 'Entries')
  await expect(row(page, /豆漿油條 NT\$65 Food Cash/)).toBeVisible()
  await expect(row(page, /文具套組 NT\$240 Education Card/)).toBeVisible()

  // Re-importing the same CSV recognizes duplicates and prevents double import.
  await goTo(page, 'Settings')
  await page.getByLabel('Import CSV').setInputFiles(csvPath)
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('0 ready to import')).toBeVisible()
  await expect(dialog.getByText('2 already imported')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Import 0 entries', exact: true })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
})

test('switching language keeps the current tab', async ({ page, server }) => {
  await openApp(page)
  await connect(page, server)

  await goTo(page, 'Summary')
  await page.getByRole('button', { name: '繁體中文', exact: true }).click()
  await expect(page.getByRole('tab', { name: '統計', selected: true })).toBeVisible()

  await page.getByRole('tab', { name: '設定' }).click()
  await page.getByRole('button', { name: 'English', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'Settings', selected: true })).toBeVisible()
})

test('tab bar stays pinned at the bottom of the layout without jumping on scroll', async ({
  page,
  server,
}) => {
  await openApp(page)
  await connect(page, server)
  for (let index = 0; index < 8; index++) await add(page, `Tea ${index} 90`)

  const tabs = page.locator('.tabs')
  const scrollArea = page.locator('.app-scroll')
  await expect(tabs).toBeVisible()
  await expect(tabs).not.toHaveCSS('position', 'fixed')

  const initialBottom = await tabs.evaluate((el) => el.getBoundingClientRect().bottom)
  expect(initialBottom).toBe(844)

  await page.getByRole('textbox', { name: 'New entry' }).focus()
  await scrollArea.evaluate((el) => { el.scrollTop = el.scrollHeight })
  expect(await tabs.evaluate((el) => el.getBoundingClientRect().bottom)).toBe(844)
  await expect(tabs).toBeVisible()
})

test('edit sheet ignores stale keyboard height on open and tracks it when editing inside', async ({
  page,
  server,
}) => {
  await openApp(page)
  await connect(page, server)
  await add(page, 'Tea 90')

  await page.getByRole('textbox', { name: 'New entry' }).focus()
  await page.setViewportSize({ width: 390, height: 460 })

  const dialog = await openEntry(page, /Tea/)
  expect(await dialog.evaluate((el) => el.style.getPropertyValue('--visible'))).toBe('')

  await dialog.getByLabel('Item').focus()
  expect(await dialog.evaluate((el) => el.style.getPropertyValue('--visible'))).toBe('460px')

  await dialog.getByLabel('Category').focus()
  expect(await dialog.evaluate((el) => el.style.getPropertyValue('--visible'))).toBe('')
})
