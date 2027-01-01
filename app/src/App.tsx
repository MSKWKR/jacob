import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AuthScreen, VerifyEmailScreen } from './components/AuthScreen'
import { Dashboard } from './components/Dashboard'
import { AppHeader } from './components/AppHeader'
import { SettingsView, type Persistence } from './components/SettingsView'
import { SummaryView } from './components/SummaryView'
import { TabBar, type Tab } from './components/TabBar'
import { useCachedLiveQuery, warmQuery } from './components/useCachedLiveQuery'
import { useIsMobile } from './components/useIsMobile'
import { useSyncStatus } from './components/useSyncStatus'
import { useToday } from './components/useToday'
import { useUpdateButton } from './components/useUpdateButton'
import { getBackupStatus } from './lib/backupStatus'
import { monthOf, previousMonth } from './lib/dates'
import { t } from './lib/locale'
import { dirtyCount, recentEntries, summaryForMonth } from './lib/queries'
import { getCategories, getSettings, isSignedIn } from './lib/settings'
import { abortSync, getSnapshot, syncNow, type SyncState } from './lib/sync'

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

function SyncStatus() {
  return shortStatus(useSyncStatus())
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
  const [persistence, setPersistence] = useState<Persistence>(() =>
    'storage' in navigator && 'persist' in navigator.storage ? 'checking' : 'unsupported',
  )
  const isMobile = useIsMobile()
  const today = useToday()
  const backup = useCachedLiveQuery(`backup:${today}`, () => getBackupStatus(), [today])
  const settings = useCachedLiveQuery('settings', getSettings)
  const mountedTab = useRef(false)
  const signedIn = isSignedIn(settings)
  const pendingVerification = Boolean(
    settings &&
      !signedIn &&
      settings.email &&
      !settings.emailVerified &&
      (settings.token || settings.refreshToken),
  )
  const updateButton = useUpdateButton(isMobile)
  const tabRef = useRef(tab)

  useEffect(() => {
    tabRef.current = tab
  }, [tab])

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
    window.addEventListener('offline', abortSync)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', run)
      window.removeEventListener('offline', abortSync)
      window.clearInterval(retry)
    }
  }, [signedIn])

  useEffect(() => {
    if (!signedIn) return
    const currentMonth = monthOf(today)
    const lastMonth = previousMonth(currentMonth)
    const warm = () => {
      const active = tabRef.current
      const tasks: Promise<void>[] = [
        warmQuery(`summary:${lastMonth}`, () => summaryForMonth(lastMonth)),
      ]
      if (active !== 'settings') {
        tasks.push(warmQuery('dirtyCount', dirtyCount))
      }
      if (active !== 'summary') {
        tasks.push(warmQuery('latestEntry', async () => (await recentEntries(1)).entries[0] ?? null))
      }
      if (active !== 'entries') {
        tasks.push(
          warmQuery('recent:20::', () => recentEntries(20)),
          warmQuery('categories', getCategories),
        )
      }
      if (active === 'settings') {
        tasks.push(warmQuery(`summary:${currentMonth}`, () => summaryForMonth(currentMonth)))
      }
      void Promise.all(tasks)
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 1000 })
      return () => window.cancelIdleCallback(id)
    }
    const id = window.setTimeout(warm, 250)
    return () => window.clearTimeout(id)
  }, [signedIn, today])

  useLayoutEffect(() => {
    if (!mountedTab.current) {
      mountedTab.current = true
      return
    }
    scrollArea.current?.scrollTo(0, 0)
  }, [tab])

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

  return (
    <>
      <AppHeader
        tab={tab}
        select={select}
        isMobile={isMobile}
        updateButton={updateButton}
        showTabs={signedIn}
        status={signedIn ? <SyncStatus /> : ''}
      />
      <div ref={scrollArea} className="app-scroll">
        {settings && !signedIn && (pendingVerification ? <VerifyEmailScreen email={settings.email!} /> : <AuthScreen />)}
        {settings && !signedIn && isMobile && updateButton}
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
            {tab === 'settings' && isMobile && updateButton}
            {tab === 'settings' && <SettingsView persistence={persistence} today={today} />}
          </main>
        )}
      </div>
      {signedIn && isMobile && <TabBar tab={tab} onSelect={select} />}
    </>
  )
}
