export type Theme = 'light' | 'dark'

const STORAGE_KEY = 'jacob-theme'
const DARK_QUERY = '(prefers-color-scheme: dark)'
const THEME_COLOR: Record<Theme, string> = {
  light: '#FFC42E',
  dark: '#1B4A3E',
}

export function getSavedTheme(): Theme | null {
  if (typeof window === 'undefined') return null
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY)
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch {
    return null
  }
}

export function getSystemTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light'
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

export function getInitialTheme(): Theme {
  return getSavedTheme() ?? getSystemTheme()
}

function syncThemeColor(theme: Theme | null): void {
  if (typeof document === 'undefined') return
  const metas = document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')
  for (const meta of metas) {
    if (theme) {
      meta.content = THEME_COLOR[theme]
    } else if (meta.media.includes('dark')) {
      meta.content = THEME_COLOR.dark
    } else {
      meta.content = THEME_COLOR.light
    }
  }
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
  syncThemeColor(saved)
  return saved ?? getSystemTheme()
}

export function setThemePreference(theme: Theme): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, theme)
    } catch {
      // Storage may be unavailable in restricted contexts; still apply for this session.
    }
  }
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = theme
  }
  syncThemeColor(theme)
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
