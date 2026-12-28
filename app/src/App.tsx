import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { AuthScreen, VerifyEmailScreen } from './components/AuthScreen'
import { Dashboard } from './components/Dashboard'
import { Icon } from './components/Icon'
import { SettingsView, type Persistence } from './components/SettingsView'
import { SummaryView } from './components/SummaryView'
import { TabBar, type Tab } from './components/TabBar'
import { Wordmark } from './components/Wordmark'
import { useCachedLiveQuery, warmQuery } from './components/useCachedLiveQuery'
import { useIsMobile } from './components/useIsMobile'
import { useSyncStatus } from './components/useSyncStatus'
import { useToday } from './components/useToday'
import { getBackupStatus } from './lib/backupStatus'
import { monthOf } from './lib/dates'
import { changeLanguage, t } from './lib/locale'
import { gsap, MOTION, prefersReducedMotion, useGSAP } from './lib/motion'
import { dirtyCount, entriesForMonth, recentEntries } from './lib/queries'
import { getCategories, getSettings } from './lib/settings'
import { summarize } from './lib/summarize'
import { getInitialTheme, setThemePreference, subscribeSystemTheme, type Theme } from './lib/theme'
import { getSnapshot, syncNow, type SyncState } from './lib/sync'

function shortStatus(state: SyncState): string {
  if (state.status === 'idle') return ''
  if (state.status === 'syncing') return t('Syncing…', '同步中…')
  if (state.status === 'ok') return t('Synced', '已同步')
  if (state.error === null) return ''
  return {
    not_configured: '',
    unauthorized: t('Not synced: sign in again', '尚未同步：請重新登入'),
    unverified_email: t('Not synced: email not verified', '尚未同步：信箱尚未驗證'),
    busy: t('Not synced: server busy', '尚未同步：伺服器忙碌中'),
    wrong_ledger: t('Not synced: wrong ledger', '尚未同步：帳本不符'),
    forbidden_origin: t('Not synced: server refused', '尚未同步：伺服器拒絕連線'),
    unreachable: t('Not synced: server unreachable', '尚未同步：無法連上伺服器'),
    server: t('Not synced: server error', '尚未同步：伺服器發生錯誤'),
  }[state.error]
}

const TAB_KEY = 'jacob-tab'

function readSavedTab(): Tab {
  try {
    const saved = window.sessionStorage.getItem(TAB_KEY)
    if (saved === 'entries' || saved === 'summary' || saved === 'settings') return saved
  } catch {
    // Ignore storage access failures.
  }
  return 'entries'
}

export default function App() {
  const [tab, setTab] = useState<Tab>(readSavedTab)
  // The entry box takes focus when the app opens on Entries, not on every return to the tab.
  const [opened, setOpened] = useState(() => readSavedTab() === 'entries')
  const scrollArea = useRef<HTMLDivElement>(null)
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const themeIcon = useRef<SVGSVGElement>(null)
  const themeToggled = useRef(false)
  const [persistence, setPersistence] = useState<Persistence>(() =>
    'storage' in navigator && 'persist' in navigator.storage ? 'checking' : 'unsupported',
  )
  const isMobile = useIsMobile()
  const today = useToday()
  const backup = useCachedLiveQuery(`backup:${today}`, () => getBackupStatus(), [today])
  const settings = useCachedLiveQuery('settings', getSettings)
  const mountedTab = useRef(false)
  const signedIn = Boolean(
    settings?.ledger && settings.emailVerified && (settings.token || settings.refreshToken),
  )
  const pendingVerification = Boolean(
    settings &&
      !signedIn &&
      settings.email &&
      !settings.emailVerified &&
      (settings.token || settings.refreshToken),
  )
  const sync = useSyncStatus()
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  useEffect(() => {
    if (!signedIn) return
    void navigator.storage
      ?.persist?.()
      .then((granted) => setPersistence(granted ? 'granted' : 'denied'))
      .catch(() => setPersistence('unsupported'))
  }, [signedIn])

  useEffect(() => {
    if (!signedIn) return
    const run = () => void syncNow()
    const visible = () => {
      if (document.visibilityState === 'visible') run()
    }
    const retry = window.setInterval(() => {
      if (['unreachable', 'busy'].includes(getSnapshot().error ?? '')) visible()
    }, 30_000)
    run()
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', run)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', run)
      window.clearInterval(retry)
    }
  }, [signedIn])

  useEffect(() => {
    if (!signedIn) return
    const currentMonth = monthOf(today)
    void Promise.all([
      warmQuery('recent:20::', () => recentEntries(20)),
      warmQuery('categories', getCategories),
      warmQuery('dirtyCount', dirtyCount),
      warmQuery('latestEntry', async () => (await recentEntries(1)).entries[0] ?? null),
      warmQuery(`summary:${currentMonth}`, async () => summarize(await entriesForMonth(currentMonth), currentMonth)),
    ])
  }, [signedIn, today])

  useEffect(() => subscribeSystemTheme(setTheme), [])

  useLayoutEffect(() => {
    if (!mountedTab.current) {
      mountedTab.current = true
      return
    }
    scrollArea.current?.scrollTo(0, 0)
  }, [tab])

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
    { dependencies: [theme] },
  )

  function toggleTheme() {
    themeToggled.current = true
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setThemePreference(next)
    setTheme(next)
  }

  function select(next: Tab) {
    if (next === tab) return
    setTab(next)
    setOpened(false)
    try {
      window.sessionStorage.setItem(TAB_KEY, next)
    } catch {
      // Ignore storage access failures.
    }
  }

  const themeLabel =
    theme === 'dark'
      ? t('Switch to light mode', '切換為淺色模式')
      : t('Switch to dark mode', '切換為深色模式')

  return (
    <>
      <header>
        <div className="identity">
          <h1>
            <span className="sr-only">JACOB</span>
            <Wordmark />
            {import.meta.env.MODE === 'demo' && <span className="demo-label">{t('Demo', '測試版')}</span>}
          </h1>
          <p role="status">{signedIn ? shortStatus(sync) : ''}</p>
        </div>
        {signedIn && !isMobile && <TabBar tab={tab} onSelect={select} />}
        <div className="tools">
          {needRefresh && (
            <button type="button" onClick={() => void updateServiceWorker(true)}>
              {t('Update ready', '更新已準備好')}
            </button>
          )}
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
            <svg ref={themeIcon} className="icon" viewBox="0 0 24 24" aria-hidden="true">
              {theme === 'dark' ? (
                <path d="M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M19 5l-1.4 1.4M5 19l1.4-1.4M19 19l-1.4-1.4" />
              ) : (
                <path d="M21 13A9 9 0 1 1 11 3a7 7 0 0 0 10 10Z" />
              )}
            </svg>
          </button>
        </div>
      </header>
      <div ref={scrollArea} className="app-scroll">
        {settings && !signedIn && (pendingVerification ? <VerifyEmailScreen email={settings.email!} /> : <AuthScreen />)}
        {signedIn && (
          <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
            {backup?.stale && (
              <p className="stale">
                {t(
                  `Not backed up for ${backup.days} days. Sync or export a copy in Settings.`,
                  `已 ${backup.days} 天未備份。請在「設定」同步或匯出備份。`,
                )}
              </p>
            )}
            {tab === 'entries' && (
              <Dashboard today={today} autoFocus={opened} onSummary={() => select('summary')} />
            )}
            {tab === 'summary' && <div className="overview"><SummaryView today={today} /></div>}
            {tab === 'settings' && <SettingsView persistence={persistence} today={today} />}
          </main>
        )}
      </div>
      {signedIn && isMobile && <TabBar tab={tab} onSelect={select} />}
    </>
  )
}
