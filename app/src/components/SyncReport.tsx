import type { SyncState } from '../lib/sync'
import { useSyncStatus } from './useSyncStatus'

function report(state: SyncState) {
  if (state.status === 'idle') return null
  if (state.status === 'syncing') return <p>Syncing…</p>
  if (state.status === 'ok') return <p>OK. Connected and synced.</p>
  switch (state.error) {
    case 'not_configured':
      return <p>No server set up. Entries are kept on this phone only.</p>
    case 'unauthorized':
      return <p>Wrong token. {state.message}</p>
    case 'unreachable':
      return (
        <>
          <p>Server unreachable. Check that:</p>
          <ul>
            <li>Tailscale is on, on this phone.</li>
            <li>The server URL is right.</li>
            <li>
              The server’s JACOB_ALLOWED_ORIGIN is exactly <code>{location.origin}</code>. A refusal
              for this reason also looks like a network failure.
            </li>
          </ul>
        </>
      )
    case 'forbidden_origin':
      return (
        <p>
          {state.message} Set JACOB_ALLOWED_ORIGIN on the server to <code>{location.origin}</code>.
        </p>
      )
    default:
      return <p>Sync failed. {state.message}</p>
  }
}

export function SyncReport() {
  return (
    <div className="report" role="status">
      {report(useSyncStatus())}
    </div>
  )
}
