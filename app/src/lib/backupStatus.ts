import { db, getMeta } from './db'

const DAY = 86_400_000
const STALE_AFTER = 3 * DAY

/** Whole days since the last backup, or since the oldest entry if there never was one. */
export function daysSinceBackup(
  lastBackupAt: string | null,
  oldestCreatedAt: string | null,
  now: Date = new Date(),
): number | null {
  const since = lastBackupAt ?? oldestCreatedAt
  if (!since) return null
  return Math.max(0, Math.floor((now.getTime() - Date.parse(since)) / DAY))
}

export function isStale(
  lastBackupAt: string | null,
  oldestCreatedAt: string | null,
  now: Date = new Date(),
): boolean {
  const since = lastBackupAt ?? oldestCreatedAt
  return since !== null && now.getTime() - Date.parse(since) > STALE_AFTER
}

export interface BackupStatus {
  lastBackupAt: string | null
  days: number | null
  stale: boolean
}

/** For useLiveQuery. Avoids locking or observing `entries` once a backup timestamp exists. */
export async function getBackupStatus(now: Date = new Date()): Promise<BackupStatus> {
  const lastBackupAt = (await getMeta<string>('last_backup_at')) ?? null
  if (lastBackupAt) {
    return {
      lastBackupAt,
      days: daysSinceBackup(lastBackupAt, null, now),
      stale: isStale(lastBackupAt, null, now),
    }
  }
  let oldest: string | null = null
  await db.entries.each((e) => {
    if (!oldest || e.created_at < oldest) oldest = e.created_at
  })
  return {
    lastBackupAt: null,
    days: daysSinceBackup(null, oldest, now),
    stale: isStale(null, oldest, now),
  }
}
