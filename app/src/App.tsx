import { useLiveQuery } from 'dexie-react-hooks'
import { useEffect, useState } from 'react'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { EntriesView } from './components/EntriesView'
import { SettingsView, type Persistence } from './components/SettingsView'
import { SummaryView } from './components/SummaryView'
import { TabBar, type Tab } from './components/TabBar'
import { useSyncStatus } from './components/useSyncStatus'
import { useToday } from './components/useToday'
import { getBackupStatus } from './lib/backupStatus'
import { syncNow, type SyncState } from './lib/sync'

function shortStatus(state: SyncState): string {
  if (state.status === 'idle') return ''
  if (state.status === 'syncing') return 'Syncing…'
  if (state.status === 'ok') return 'Synced'
  if (state.error === null) return ''
  return {
    not_configured: 'On this phone only',
    unauthorized: 'Not synced: wrong token',
    forbidden_origin: 'Not synced: server refused',
    unreachable: 'Not synced: server unreachable',
    server: 'Not synced: server error',
  }[state.error]
}

export default function App() {
  const [tab, setTab] = useState<Tab>('entries')
  // The entry box takes focus when the app opens, not on every return to the tab.
  const [opened, setOpened] = useState(true)
  const [persistence, setPersistence] = useState<Persistence>(() =>
    'storage' in navigator && 'persist' in navigator.storage ? 'checking' : 'unsupported',
  )
  const today = useToday()
  const backup = useLiveQuery(() => getBackupStatus(), [today])
  const sync = useSyncStatus()
  const {
    needRefresh: [needRefresh],
    updateServiceWorker,
  } = useRegisterSW()

  useEffect(() => {
    void navigator.storage
      ?.persist?.()
      .then((granted) => setPersistence(granted ? 'granted' : 'denied'))
      .catch(() => setPersistence('unsupported'))
  }, [])

  useEffect(() => {
    const run = () => void syncNow()
    const visible = () => {
      if (document.visibilityState === 'visible') run()
    }
    run()
    document.addEventListener('visibilitychange', visible)
    window.addEventListener('online', run)
    return () => {
      document.removeEventListener('visibilitychange', visible)
      window.removeEventListener('online', run)
    }
  }, [])

  function select(next: Tab) {
    setTab(next)
    setOpened(false)
    window.scrollTo(0, 0)
  }

  return (
    <>
      <header>
        <h1>JACOB</h1>
        <p role="status">{shortStatus(sync)}</p>
        {needRefresh && (
          <button type="button" onClick={() => void updateServiceWorker(true)}>
            Update ready
          </button>
        )}
      </header>
      {backup?.stale && (
        <p className="stale">
          Not backed up for {backup.days} days. Sync or export a copy in Settings.
        </p>
      )}
      <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
        {tab === 'entries' && <EntriesView today={today} autoFocus={opened} />}
        {tab === 'summary' && <SummaryView today={today} />}
        {tab === 'settings' && <SettingsView persistence={persistence} today={today} />}
      </main>
      <TabBar tab={tab} onSelect={select} />
    </>
  )
}
