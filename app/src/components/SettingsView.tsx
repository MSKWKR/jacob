import { useState } from 'react'
import { version } from '../../package.json'
import { getBackupStatus } from '../lib/backupStatus'
import { signOut } from '../lib/firebaseAuth'
import { t } from '../lib/locale'
import { dirtyCount } from '../lib/queries'
import { getSettings } from '../lib/settings'
import { syncNow } from '../lib/sync'
import { ColorThemePicker } from './ColorThemePicker'
import { DataFiles } from './DataFiles'
import { formatDateTime } from './format'
import { SyncReport } from './SyncReport'
import { useCachedLiveQuery } from './useCachedLiveQuery'
import { useSyncStatus } from './useSyncStatus'

export type Persistence = 'checking' | 'granted' | 'denied' | 'unsupported'

const PERSISTENCE: Record<Persistence, string> = {
  checking: t('Checking…', '檢查中…'),
  granted: t('Protected', '已設為持久儲存'),
  denied: t('The browser may clear local data. Keep a backup.', '瀏覽器可能清除本機資料。請保留備份。'),
  unsupported: t('This browser lacks persistent storage. Keep a backup.', '此瀏覽器不支援持久儲存。請保留備份。'),
}

export function SettingsView({ persistence, today }: { persistence: Persistence; today: string }) {
  const settings = useCachedLiveQuery('settings', getSettings)
  const backup = useCachedLiveQuery(`backup:${today}`, () => getBackupStatus(), [today])
  const unsynced = useCachedLiveQuery('dirtyCount', dirtyCount)
  const sync = useSyncStatus()
  const [syncAttempt, setSyncAttempt] = useState(0)
  const [confirmSignOut, setConfirmSignOut] = useState(false)
  const [busy, setBusy] = useState(false)
  const syncing = sync.status === 'syncing'

  function handleSyncNow() {
    if (syncing || busy) return
    setSyncAttempt((count) => count + 1)
    void syncNow()
  }

  async function doSignOut() {
    setBusy(true)
    try {
      await signOut()
    } finally {
      setBusy(false)
      setConfirmSignOut(false)
    }
  }

  return (
    <div className="preferences">
      <div className="preferences-stack">
        <section className="lid" aria-labelledby="safety-heading">
          <h2 id="safety-heading">{t('Is it backed up?', '備份狀態')}</h2>
          <dl className="facts">
            <div>
              <dt>{t('Last backed up', '上次同步')}</dt>
              <dd>
                {backup && (backup.lastBackupAt ? formatDateTime(backup.lastBackupAt) : t('Never', '尚未同步'))}
              </dd>
            </div>
            <div>
              <dt>{t('Changes not yet on the server', '尚未同步的變更')}</dt>
              <dd>{unsynced}</dd>
            </div>
            <div>
              <dt>{t('Storage on this phone', '此裝置的儲存狀態')}</dt>
              <dd>{PERSISTENCE[persistence]}</dd>
            </div>
          </dl>
        </section>
        <section className="plate" aria-labelledby="account-heading">
          <h2 id="account-heading">{t('Account', '帳號')}</h2>
          {settings && (
            <>
              <p>
                {t('Signed in as ', '已登入帳號：')}{settings.email ?? settings.ledger}
              </p>
              <div className="actions">
                <button
                  type="button"
                  disabled={syncing || busy}
                  aria-busy={syncing}
                  onClick={handleSyncNow}
                >
                  {syncing ? t('Syncing…', '同步中…') : t('Sync now', '立即同步')}
                </button>
                {import.meta.env.MODE !== 'demo' && !confirmSignOut && (
                  <button type="button" className="quiet" onClick={() => setConfirmSignOut(true)}>
                    {t('Sign out', '登出')}
                  </button>
                )}
              </div>
              {confirmSignOut && (
                <div className="delete confirm-reveal">
                  <p role="status">
                    {(unsynced ?? 0) > 0
                      ? t(
                          `You have ${unsynced} unsynced changes. Signing out clears local data on this device.`,
                          `您還有 ${unsynced} 筆變更尚未同步。登出會清除此裝置上的本機資料。`,
                        )
                      : t(
                          'Sign out and clear local data on this device?',
                          '要登出並清除此裝置上的本機資料嗎？',
                        )}
                  </p>
                  <div className="actions">
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      aria-busy={busy}
                      onClick={() => void doSignOut()}
                    >
                      {busy ? t('Signing out…', '登出中…') : t('Yes, sign out', '確定登出')}
                    </button>
                    <button type="button" disabled={busy} onClick={() => setConfirmSignOut(false)}>
                      {t('Cancel', '取消')}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          <SyncReport attempt={syncAttempt} />
          <footer className="credits">
            <p>
              {t('Powered by ', '由 TypeSafe 的決策模型 ')}<strong>Jev</strong>
              {t(', TypeSafe’s decision model', ' 提供技術支援')}
            </p>
            <p>
              {t('Made by ', '由 ')}<strong>MSKWKR</strong>{t('', ' 製作')}
              <span className="copyright">v{version}</span>
              <span className="copyright">© {today.slice(0, 4)}</span>
            </p>
          </footer>
        </section>
      </div>
      <div className="preferences-stack">
        <ColorThemePicker />
        <DataFiles />
      </div>
    </div>
  )
}
