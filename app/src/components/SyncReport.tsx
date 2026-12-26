import type { SyncState } from '../lib/sync'
import { t } from '../lib/locale'
import { useSyncStatus } from './useSyncStatus'

function report(state: SyncState) {
  if (state.status === 'idle') return null
  if (state.status === 'syncing') return <p>{t('Syncing…', '同步中…')}</p>
  if (state.status === 'ok') return <p>{t('OK. Connected and synced.', '已連線並同步。')}</p>
  switch (state.error) {
    case 'not_configured':
      return <p>{t('Sign in to sync.', '請登入帳號以同步。')}</p>
    case 'unauthorized':
      return <p>{t('Session expired. Sign out and sign in again.', '登入狀態已過期，請登出後重新登入。')}</p>
    case 'unverified_email':
      return <p>{t('Email address is not verified.', '電子郵件尚未驗證。')}</p>
    case 'wrong_ledger':
      return <p>{t('This account belongs to another ledger.', '此帳號屬於其他帳本。')}</p>
    case 'unreachable':
      return <p>{t('Server unreachable. Check Tailscale and the server.', '無法連上伺服器。請檢查 Tailscale 和伺服器。')}</p>
    case 'forbidden_origin':
      return <p>{t('Open JACOB at its Tailscale address.', '請從 JACOB 的 Tailscale 網址開啟。')}</p>
    default:
      return <p>{state.message || t('Sync failed.', '同步失敗。')}</p>
  }
}

export function SyncReport() {
  return (
    <div className="report" role="status">
      {report(useSyncStatus())}
    </div>
  )
}
