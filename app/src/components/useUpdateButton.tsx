import { useRegisterSW } from 'virtual:pwa-register/react'
import { t } from '../lib/locale'

// Keep registration alive while the button moves between the header and Settings.
export function useUpdateButton(isMobile: boolean) {
  const { needRefresh: [needRefresh], updateServiceWorker } = useRegisterSW()
  if (!needRefresh) return null
  return (
    <button
      type="button"
      className={isMobile ? 'primary update-ready' : undefined}
      onClick={() => void updateServiceWorker(true)}
    >
      {t('Update ready', '更新已準備好')}
    </button>
  )
}
