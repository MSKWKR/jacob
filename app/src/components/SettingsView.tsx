import { useLiveQuery } from 'dexie-react-hooks'
import { useState, type FormEvent } from 'react'
import { getBackupStatus } from '../lib/backupStatus'
import { dirtyCount } from '../lib/queries'
import { getSettings, saveSettings, type Settings } from '../lib/settings'
import { syncNow } from '../lib/sync'
import { DataFiles } from './DataFiles'
import { toFormError } from './errors'
import { formatDateTime } from './format'
import { SyncReport } from './SyncReport'

export type Persistence = 'checking' | 'granted' | 'denied' | 'unsupported'

const PERSISTENCE: Record<Persistence, string> = {
  checking: 'Checking…',
  granted: 'Protected',
  denied: 'Not protected. The browser may clear it, so keep a backup.',
  unsupported: 'This browser cannot protect it, so keep a backup.',
}

function ServerForm({ saved }: { saved: Settings }) {
  const [url, setUrl] = useState(saved.serverUrl)
  const [token, setToken] = useState(saved.token)
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await saveSettings({ serverUrl: url, token })
      setUrl((await getSettings()).serverUrl)
      await syncNow()
    } catch (failure) {
      setError(toFormError(failure).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={save} noValidate>
      <label className="field">
        <span>Server URL</span>
        <input
          type="text"
          inputMode="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error !== ''}
        />
      </label>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="token">
        <label className="field">
          <span>Token</span>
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
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      <div className="actions">
        <button type="submit" className="primary" disabled={busy}>
          Save and test
        </button>
        <button type="button" onClick={() => void syncNow()}>
          Sync now
        </button>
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
        <h2 id="safety-heading">Is it backed up?</h2>
        <dl className="facts">
          <div>
            <dt>Last backed up</dt>
            <dd>
              {backup && (backup.lastBackupAt ? formatDateTime(backup.lastBackupAt) : 'Never')}
            </dd>
          </div>
          <div>
            <dt>Changes not yet on the server</dt>
            <dd>{unsynced}</dd>
          </div>
          <div>
            <dt>Storage on this phone</dt>
            <dd>{PERSISTENCE[persistence]}</dd>
          </div>
        </dl>
      </section>
      <div className="plate">
        <section aria-labelledby="server-heading">
          <h2 id="server-heading">Server</h2>
          {settings && <ServerForm saved={settings} />}
          <SyncReport />
        </section>
        <DataFiles />
      </div>
    </>
  )
}
