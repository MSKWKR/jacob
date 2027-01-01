import { useLiveQuery } from 'dexie-react-hooks'
import { getSessionEpoch, onSessionReset } from '../lib/sessionEpoch'

const cache = new Map<string, unknown>()
const versions = new Map<string, number>()

onSessionReset(() => {
  cache.clear()
  versions.clear()
})

function nextVersion(key: string): number {
  const version = (versions.get(key) ?? 0) + 1
  versions.set(key, version)
  return version
}

/** Pre-populates a query key in the background so switching tabs renders complete on frame 0. */
export async function warmQuery<T>(key: string, querier: () => Promise<T> | T): Promise<void> {
  const epoch = getSessionEpoch()
  const version = nextVersion(key)
  try {
    const result = await querier()
    if (epoch === getSessionEpoch() && versions.get(key) === version) {
      cache.set(key, result)
    }
  } catch {
    // Background warmup failure is harmless; the live query will run when mounted.
  }
}

/**
 * Like useLiveQuery, but serves the cached value for `key` immediately on both initial mount
 * and key changes so tab switches and month swipes never flash stale or empty frames.
 */
export function useCachedLiveQuery<T>(
  key: string,
  querier: () => Promise<T> | T,
  deps: unknown[] = [],
  fallback?: T,
): T | undefined {
  const live = useLiveQuery(
    async () => {
      const epoch = getSessionEpoch()
      const version = nextVersion(key)
      const result = await querier()
      if (epoch === getSessionEpoch() && versions.get(key) === version) {
        cache.set(key, result)
      }
      return { key, result }
    },
    [key, ...deps],
  )
  if (live && live.key === key) return live.result
  if (cache.has(key)) return cache.get(key) as T
  return live ? live.result : fallback
}
