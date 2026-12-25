let epoch = 0
const listeners = new Set<() => void>()

export function getSessionEpoch(): number {
  return epoch
}

export function onSessionReset(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function bumpSessionEpoch(): number {
  epoch += 1
  for (const listener of listeners) listener()
  return epoch
}
