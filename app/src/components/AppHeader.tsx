import { useEffect, useRef, useState, type ReactNode } from 'react'
import { changeLanguage, t } from '../lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from '../lib/motion'
import { getInitialTheme, setThemePreference, subscribeSystemTheme, type Theme } from '../lib/theme'
import { Icon } from './Icon'
import { TabBar, type Tab } from './TabBar'
import { Wordmark } from './Wordmark'

export function AppHeader({ tab, select, isMobile, showTabs, updateButton, status }: {
  tab: Tab
  select: (tab: Tab) => void
  isMobile: boolean
  showTabs: boolean
  updateButton: ReactNode
  status?: ReactNode
}) {
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const themeIcon = useRef<SVGSVGElement>(null)
  const themeToggled = useRef(false)

  useEffect(() => subscribeSystemTheme(setTheme), [])

  useGSAP(
    () => {
      if (!themeToggled.current || !themeIcon.current || prefersReducedMotion()) return
      gsap.fromTo(
        themeIcon.current,
        { rotation: theme === 'dark' ? -45 : 45, scale: 0.78, opacity: 0.5 },
        {
          rotation: 0,
          scale: 1,
          opacity: 1,
          duration: 0.24,
          ease: MOTION.easeOut,
          overwrite: 'auto',
          clearProps: 'transform,opacity',
        },
      )
    },
    { scope: themeIcon, dependencies: [theme] },
  )

  function toggleTheme() {
    themeToggled.current = true
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setThemePreference(next)
    setTheme(next)
  }

  const themeLabel =
    theme === 'dark'
      ? t('Switch to light mode', '切換為淺色模式')
      : t('Switch to dark mode', '切換為深色模式')

  return (
    <header>
      <div className="identity">
        <h1>
          <span className="sr-only">JACOB</span>
          <Wordmark />
          {import.meta.env.MODE === 'demo' && <span className="demo-label">{t('Demo', '測試版')}</span>}
        </h1>
        {status !== undefined && <p role="status">{status}</p>}
      </div>
      {showTabs && !isMobile && <TabBar tab={tab} onSelect={select} />}
      <div className="tools">
        {!isMobile && updateButton}
        <button type="button" onClick={changeLanguage}>
          <Icon name="globe" />{t('繁體中文', 'English')}
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={themeLabel}
          title={themeLabel}
          onClick={toggleTheme}
        >
          <Icon ref={themeIcon} name={theme === 'dark' ? 'sun' : 'moon'} />
        </button>
      </div>
    </header>
  )
}
