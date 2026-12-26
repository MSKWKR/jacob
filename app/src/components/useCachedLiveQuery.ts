import { useLiveQuery } from 'dexie-react-hooks'
import { getSessionEpoch, onSessionReset } from '../lib/sessionEpoch'

const cache = new Map<string, unknown>()

onSessionReset(() => {
  cache.clear()
})

/** Pre-populates a query key in the background so switching tabs renders complete on frame 0. */
export async function warmQuery<T>(key: string, querier: () => Promise<T> | T): Promise<void> {
  const epoch = getSessionEpoch()
  try {
    const result = await querier()
    if (epoch === getSessionEpoch()) cache.set(key, result)
  } catch {
    // Background warmup failure is harmless; the live query will run when mounted.
  }
}

/**
 * Like useLiveQuery, but seeds the initial render from the last known value for `key`
 * so remounting a tab never flashes an empty first frame before IndexedDB resolves.
 */
export function useCachedLiveQuery<T>(
  key: string,
  querier: () => Promise<T> | T,
  deps: unknown[] = [],
  fallback?: T,
): T | undefined {
  const initial = (cache.has(key) ? cache.get(key) : fallback) as T | undefined
  return useLiveQuery(
    async () => {
      const epoch = getSessionEpoch()
      const result = await querier()
      if (epoch === getSessionEpoch()) cache.set(key, result)
      return result
    },
    [key, ...deps],
    initial,
  )
}
