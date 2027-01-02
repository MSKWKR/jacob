import { defaultColorTheme, findColorTheme, type ColorTheme } from './colorThemes'

export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'jacob-theme'
const COLOR_KEY = 'jacob-color-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'

function readPreference(key: string): string | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function savePreference(key: string, value: string): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage may be unavailable in restricted contexts. Still apply for this session.
  }
}

export function getSavedTheme(): Theme | null {
  const saved = readPreference(STORAGE_KEY)
  return saved === 'light' || saved === 'dark' ? saved : null
}

export function getSystemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light'
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

export function getInitialTheme(): Theme {
  return getSavedTheme() ?? getSystemTheme()
}

export function getColorTheme(): ColorTheme {
  if (typeof document === 'undefined') return defaultColorTheme
  return findColorTheme(document.documentElement.dataset.colorTheme)
}

function syncThemeColor(): void {
  if (typeof document === 'undefined') return
  const mode = document.documentElement.dataset.theme
  const darkSurface = window.getComputedStyle(document.documentElement)
    .getPropertyValue('--surface-dark').trim() || '#1A2925'
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    const dark = mode ? mode === 'dark' : meta.media.includes('dark')
    meta.content = dark ? darkSurface : '#FFFFFF'
  }
  const colorScheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')
  if (colorScheme) {
    colorScheme.content = mode === 'light' || mode === 'dark' ? mode : 'light dark'
  }
}

function applyColorTheme(theme: ColorTheme): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  if (theme.id === defaultColorTheme.id) {
    delete root.dataset.colorTheme
  } else {
    root.dataset.colorTheme = theme.id
  }
  syncThemeColor()
}

export function setColorThemePreference(theme: ColorTheme): void {
  savePreference(COLOR_KEY, theme.id)
  applyColorTheme(theme)
}

export function applySavedTheme(): Theme {
  const saved = getSavedTheme()
  if (typeof document !== 'undefined') {
    if (saved) {
      document.documentElement.dataset.theme = saved
    } else {
      delete document.documentElement.dataset.theme
    }
  }
  applyColorTheme(findColorTheme(readPreference(COLOR_KEY)))
  return saved ?? getSystemTheme()
}

export function setThemePreference(theme: Theme): void {
  savePreference(STORAGE_KEY, theme)
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
  }
  syncThemeColor()
}

export function subscribeSystemTheme(onChange: (theme: Theme) => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const media = window.matchMedia(DARK_QUERY)
  const listener = (event: MediaQueryListEvent) => {
    const explicit = typeof document !== 'undefined' && Boolean(document.documentElement.dataset.theme)
    if (getSavedTheme() === null && !explicit) {
      onChange(event.matches ? 'dark' : 'light')
    }
  }
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}
