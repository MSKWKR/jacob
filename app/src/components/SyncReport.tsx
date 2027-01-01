import type { SyncState } from '../lib/sync'
import { t } from '../lib/locale'
import { useSyncStatus } from './useSyncStatus'

function reportText(state: SyncState): string | null {
  if (state.status === 'idle') return null
  if (state.status === 'syncing') return t('Syncing…', '同步中…')
  if (state.status === 'ok') return t('Connected and synced.', '已連線並同步。')
  switch (state.error) {
    case 'not_configured':
      return t('Sign in to sync.', '請登入帳號以同步。')
    case 'unauthorized':
      return t('Session expired. Sign out and sign in again.', '登入狀態已過期，請登出後重新登入。')
    case 'unverified_email':
      return t('Email address is not verified.', '電子郵件尚未驗證。')
    case 'wrong_ledger':
      return t('This account belongs to another ledger.', '此帳號屬於其他帳本。')
    case 'unreachable':
      return t('Server unreachable. Check Tailscale and the server.', '無法連上伺服器。請檢查 Tailscale 和伺服器。')
    case 'forbidden_origin':
      return t('Open JACOB at its Tailscale address.', '請從 JACOB 的 Tailscale 網址開啟。')
    default:
      return state.message || t('Sync failed.', '同步失敗。')
  }
}

export function SyncReport({ attempt = 0 }: { attempt?: number }) {
  const state = useSyncStatus()
  const text = reportText(state)
  const isError = state.status === 'error'
  return (
    <div className={isError ? 'report error' : 'report'} role={isError ? 'alert' : 'status'}>
      {text && (
        <p
          key={`${attempt}-${state.status}-${state.error ?? ''}`}
          className={attempt > 0 ? 'confirm-reveal' : undefined}
        >
          {text}
        </p>
      )}
    </div>
  )
}
