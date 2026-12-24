import { useSyncExternalStore } from 'react'
import { getSnapshot, subscribe, type SyncState } from '../lib/sync'

export function useSyncStatus(): SyncState {
  return useSyncExternalStore(subscribe, getSnapshot)
}
