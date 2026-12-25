import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type FormEvent } from 'react'
import { getBackupStatus } from '../lib/backupStatus'
import { ApiError } from '../lib/api'
import { t } from '../lib/locale'
import { dirtyCount } from '../lib/queries'
import { getSettings, pairDevice } from '../lib/settings'
import { syncNow } from '../lib/sync'
import { DataFiles } from './DataFiles'
import { toFormError } from './errors'
import { formatDateTime } from './format'
import { SyncReport } from './SyncReport'

export type Persistence = 'checking' | 'granted' | 'denied' | 'unsupported'

const PERSISTENCE: Record<Persistence, string> = {
  checking: t('Checking…', '檢查中…'),
  granted: t('Protected', '已設為持久儲存'),
  denied: t('The browser may clear local data. Keep a backup.', '瀏覽器可能清除本機資料。請保留備份。'),
  unsupported: t('This browser lacks persistent storage. Keep a backup.', '此瀏覽器不支援持久儲存。請保留備份。'),
}

export function DeviceForm({ paired = false }: { paired?: boolean }) {
  const demo = import.meta.env.MODE === 'demo'
  const [token, setToken] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await pairDevice(demo ? 'demo' : token)
      setToken('')
      await syncNow()
    } catch (failure) {
      setError(failure instanceof ApiError && failure.kind === 'unreachable'
        ? t('Server unreachable. Turn on Tailscale and try again.', '無法連上伺服器。請開啟 Tailscale 後再試一次。')
        : toFormError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} noValidate>
      {!demo && <div className="token">
        <label className="field">
          <span>{t('Device code', '裝置代碼')}</span>
          <input
            type={visible ? 'text' : 'password'}
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
          />
        </label>
        <button type="button" aria-pressed={visible} onClick={() => setVisible(!visible)}>
          {visible ? t('Hide', '隱藏') : t('Show', '顯示')}
        </button>
      </div>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {(!demo || !paired) && <button type="submit" className="primary" disabled={busy || (!demo && !token.trim())}>
          {demo ? t('Open demo', '開啟測試版') : paired ? t('Update code', '更新代碼') : t('Connect', '連接')}
        </button>}
        {paired && <button type="button" onClick={() => void syncNow()}>
          {t('Sync now', '立即同步')}
        </button>}
      </div>
    </form>
  )
}

export function SettingsView({ persistence, today }: { persistence: Persistence; today: string }) {
  const settings = useLiveQuery(getSettings)
  const backup = useLiveQuery(() => getBackupStatus(), [today])
  const unsynced = useLiveQuery(dirtyCount)

  return (
    <>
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
      <div className="plate">
        <DataFiles />
        <section aria-labelledby="server-heading">
          <h2 id="server-heading">{t('Server', '伺服器')}</h2>
          {settings && <>
            <p>{t('Ledger', '帳本')}：{settings.ledger}</p>
            <DeviceForm paired />
          </>}
          <SyncReport />
        </section>
      </div>
    </>
  )
}
