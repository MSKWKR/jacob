import type { SyncState } from '../lib/sync'
import { t } from '../lib/locale'
import { useSyncStatus } from './useSyncStatus'

function report(state: SyncState) {
  if (state.status === 'idle') return null
  if (state.status === 'syncing') return <p>{t('Syncing…', '同步中…')}</p>
  if (state.status === 'ok') return <p>{t('OK. Connected and synced.', '已連線並同步。')}</p>
  switch (state.error) {
    case 'not_configured':
      return <p>{t('Enter your device code to sync.', '請輸入裝置代碼以同步。')}</p>
    case 'unauthorized':
      return <p>{t('Invalid device code.', '裝置代碼無效。')}</p>
    case 'wrong_ledger':
      return <p>{t('This device code belongs to another ledger.', '此裝置代碼屬於其他帳本。')}</p>
    case 'unreachable':
      return <p>{t('Server unreachable. Check Tailscale and the server.', '無法連上伺服器。請檢查 Tailscale 和伺服器。')}</p>
    case 'forbidden_origin':
      return <p>{t('Open JACOB at its Tailscale address.', '請從 JACOB 的 Tailscale 網址開啟。')}</p>
    default:
      return <p>{t('Sync failed.', '同步失敗。')}</p>
  }
}

export function SyncReport() {
  return (
    <div className="report" role="status">
      {report(useSyncStatus())}
    </div>
  )
}
