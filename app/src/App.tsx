import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { AuthScreen, VerifyEmailScreen } from './components/AuthScreen'
import { EntriesView } from './components/EntriesView'
import { SettingsView, type Persistence } from './components/SettingsView'
import { SummaryView } from './components/SummaryView'
import { TabBar, type Tab } from './components/TabBar'
import { useSyncStatus } from './components/useSyncStatus'
import { useToday } from './components/useToday'
import { getBackupStatus } from './lib/backupStatus'
import { changeLanguage, t } from './lib/locale'
import { getSettings } from './lib/settings'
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

export default function App() {
  const [tab, setTab] = useState<Tab>('entries')
  // The entry box takes focus when the app opens, not on every return to the tab.
  const [opened, setOpened] = useState(true)
  const [theme, setTheme] = useState<Theme>(getInitialTheme)
  const [persistence, setPersistence] = useState<Persistence>(() =>
    'storage' in navigator && 'persist' in navigator.storage ? 'checking' : 'unsupported',
  )
  const today = useToday()
  const backup = useLiveQuery(() => getBackupStatus(), [today])
  const settings = useLiveQuery(getSettings)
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

  useEffect(() => subscribeSystemTheme(setTheme), [])

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    setThemePreference(next)
    setTheme(next)
  }

  function select(next: Tab) {
    setTab(next)
    setOpened(false)
    window.scrollTo(0, 0)
  }

  return (
    <>
      <header>
        <h1>{import.meta.env.MODE === 'demo' ? t('JACOB Demo', 'JACOB 測試版') : 'JACOB'}</h1>
        <p role="status">{signedIn ? shortStatus(sync) : ''}</p>
        <button
          type="button"
          className="icon-button"
          aria-label={
            theme === 'dark'
              ? t('Switch to light mode', '切換為淺色模式')
              : t('Switch to dark mode', '切換為深色模式')
          }
          title={
            theme === 'dark'
              ? t('Switch to light mode', '切換為淺色模式')
              : t('Switch to dark mode', '切換為深色模式')
          }
          onClick={toggleTheme}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            {theme === 'dark' ? (
              <path d="M12 3v2M12 19v2M5.64 5.64l1.41 1.41M16.95 16.95l1.41 1.41M3 12h2M19 12h2M5.64 18.36l1.41-1.41M16.95 7.05l1.41-1.41M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" />
            ) : (
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            )}
          </svg>
        </button>
        <button type="button" onClick={changeLanguage}>
          {t('繁體中文', 'English')}
        </button>
        {needRefresh && (
          <button type="button" onClick={() => void updateServiceWorker(true)}>
            {t('Update ready', '更新已準備好')}
          </button>
        )}
      </header>
      {settings && !signedIn && (pendingVerification ? <VerifyEmailScreen email={settings.email!} /> : <AuthScreen />)}
      {signedIn && backup?.stale && (
        <p className="stale">
          {t(
            `Not backed up for ${backup.days} days. Sync or export a copy in Settings.`,
            `已 ${backup.days} 天未備份。請在「設定」同步或匯出備份。`,
          )}
        </p>
      )}
      {signedIn && (
        <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
          {tab === 'entries' && <EntriesView today={today} autoFocus={opened} />}
          {tab === 'summary' && <SummaryView today={today} />}
          {tab === 'settings' && <SettingsView persistence={persistence} today={today} />}
        </main>
      )}
      {signedIn && <TabBar tab={tab} onSelect={select} />}
    </>
  )
}
