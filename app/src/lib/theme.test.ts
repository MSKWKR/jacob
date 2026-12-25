import { afterEach, describe, expect, it } from 'vitest'
import {
  applySavedTheme,
  getInitialTheme,
  getSavedTheme,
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
    { media: '(prefers-color-scheme: light)', content: '#FFC42E' },
    { media: '(prefers-color-scheme: dark)', content: '#1B4A3E' },
  ]

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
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
      querySelectorAll: () => metas,
    },
  })

  return {
    store,
    dataset,
    metas,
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
    expect(env.metas.map((meta) => meta.content)).toEqual(['#FFC42E', '#1B4A3E'])
  })

  it('persists an explicit preference and updates document attributes and theme-color', () => {
    const env = installDom({ prefersDark: false })
    setThemePreference('dark')
    expect(env.store.get('jacob-theme')).toBe('dark')
    expect(env.dataset.theme).toBe('dark')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#1B4A3E', '#1B4A3E'])

    setThemePreference('light')
    expect(env.store.get('jacob-theme')).toBe('light')
    expect(env.dataset.theme).toBe('light')
    expect(env.metas.map((meta) => meta.content)).toEqual(['#FFC42E', '#FFC42E'])
  })

  it('ignores invalid stored values', () => {
    installDom({ saved: 'sepia', prefersDark: false })
    expect(getSavedTheme()).toBeNull()
    expect(getInitialTheme()).toBe('light')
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
})
