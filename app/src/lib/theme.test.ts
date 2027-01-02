import { afterEach, describe, expect, it } from 'vitest'
import { colorThemes, defaultColorTheme, findColorTheme } from './colorThemes'
import {
  applySavedTheme,
  getColorTheme,
  getInitialTheme,
  getSavedTheme,
  setColorThemePreference,
  setThemePreference,
  subscribeSystemTheme,
} from './theme'

function installDom(options: { saved?: string | null; prefersDark?: boolean } = {}) {
  const store = new Map<string, string>()
  if (options.saved != null) store.set('jacob-theme', options.saved)

  let dark = options.prefersDark ?? false
  const listeners = new Set<(event: MediaQueryListEvent) => void>()

  const dataset: Record<string, string | undefined> = {}
  const metas = [
    { media: '(prefers-color-scheme: light)', content: '#FFFFFF' },
    { media: '(prefers-color-scheme: dark)', content: '#1A2925' },
  ]
  const colorScheme = { content: 'light dark' }

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      getComputedStyle: () => ({
        getPropertyValue: () => dataset.colorTheme ? '#202030' : '',
      }),
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => {
          store.set(key, value)
        },
      },
      matchMedia: () => ({
        get matches() {
          return dark
        },
        addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => {
          listeners.add(listener)
        },
        removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) => {
          listeners.delete(listener)
        },
      }),
    },
  })

  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: { dataset },
      querySelector: (selector: string) => (selector === 'meta[name="color-scheme"]' ? colorScheme : null),
      querySelectorAll: () => metas,
    },
  })

  return {
    store,
    dataset,
    metas,
    colorScheme,
    setSystemDark(next: boolean) {
      dark = next
      for (const listener of listeners) {
        listener({ matches: next } as MediaQueryListEvent)
      }
    },
  }
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'window')
  Reflect.deleteProperty(globalThis, 'document')
})

describe('theme', () => {
  it('follows the system preference when nothing is saved', () => {
    const env = installDom({ prefersDark: true })
    expect(getSavedTheme()).toBeNull()
    expect(getInitialTheme()).toBe('dark')
    expect(applySavedTheme()).toBe('dark')
    expect(env.dataset.theme).toBeUndefined()
    expect(env.metas.map((meta) => meta.content)).toEqual(['#FFFFFF', '#1A2925'])
    expect(env.colorScheme.content).toBe('light dark')
  })

  it('persists an explicit preference and updates document attributes and theme-color', () => {
    const env = installDom({ prefersDark: false })
    setThemePreference('dark')
    expect(env.store.get('jacob-theme')).toBe('dark')
    expect(env.dataset.theme).toBe('dark')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#1A2925', '#1A2925'])
    expect(env.colorScheme.content).toBe('dark')

    setThemePreference('light')
    expect(env.store.get('jacob-theme')).toBe('light')
    expect(env.dataset.theme).toBe('light')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#FFFFFF', '#FFFFFF'])
    expect(env.colorScheme.content).toBe('light')
  })

  it('ignores invalid stored values', () => {
    const env = installDom({ saved: 'sepia', prefersDark: false })
    env.store.set('jacob-color-theme', 'unknown')
    expect(getSavedTheme()).toBeNull()
    expect(applySavedTheme()).toBe('light')
    expect(getColorTheme()).toBe(defaultColorTheme)
    expect(env.dataset.colorTheme).toBeUndefined()
  })

  it('restores a color theme without overriding system mode and resets it independently', () => {
    const env = installDom({ prefersDark: true })
    env.store.set('jacob-color-theme', 'lagoon')
    expect(applySavedTheme()).toBe('dark')
    expect(env.dataset.theme).toBeUndefined()
    expect(getColorTheme().id).toBe('lagoon')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#FFFFFF', '#202030'])

    setColorThemePreference(findColorTheme('sunset'))
    expect(env.store.get('jacob-color-theme')).toBe('sunset')
    expect(getSavedTheme()).toBeNull()
    setThemePreference('dark')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#202030', '#202030'])

    setColorThemePreference(defaultColorTheme)
    expect(getSavedTheme()).toBe('dark')
    expect(env.dataset.colorTheme).toBeUndefined()
    expect(env.metas.map((meta) => meta.content)).toEqual(['#1A2925', '#1A2925'])
  })

  it('tracks live system changes only until an explicit preference is chosen', () => {
    const env = installDom({ prefersDark: false })
    const seen: string[] = []
    const unsubscribe = subscribeSystemTheme((theme) => seen.push(theme))

    env.setSystemDark(true)
    expect(seen).toEqual(['dark'])

    setThemePreference('light')
    env.setSystemDark(false)
    env.setSystemDark(true)
    expect(seen).toEqual(['dark'])

    unsubscribe()
  })

  it('defines unique color themes with bilingual names and resolves new themes', () => {
    const ids = colorThemes.map((theme) => theme.id)
    expect(ids).toHaveLength(35)
    expect(new Set(ids).size).toBe(ids.length)
    expect(colorThemes.filter((theme) => theme.special)).toHaveLength(7)
    for (const theme of colorThemes) {
      expect(theme.name.trim()).not.toBe('')
      expect(theme.zh.trim()).not.toBe('')
    }
    expect(findColorTheme('graphite')).toEqual({ id: 'graphite', name: 'Graphite', zh: '石墨' })
    expect(findColorTheme('eva-01')).toEqual({ id: 'eva-01', name: 'EVA', zh: '初號', special: true })
    expect(findColorTheme('gundam')).toEqual({ id: 'gundam', name: 'Mech', zh: '鋼彈', special: true })
    expect(findColorTheme('anya')).toEqual({ id: 'anya', name: 'Anya', zh: '安妮亞', special: true })
    expect(findColorTheme('metal-gear')).toEqual({ id: 'metal-gear', name: 'Snake', zh: '諜影', special: true })
    expect(findColorTheme('reze')).toEqual({ id: 'reze', name: 'Reze', zh: '蕾潔', special: true })
  })
})
