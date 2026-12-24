import { useEffect, useState } from 'react'
import { localToday } from '../lib/dates'

/** The local date, refreshed when the app returns to the foreground and while it stays open. */
export function useToday(): string {
  const [today, setToday] = useState(() => localToday())
  useEffect(() => {
    const refresh = () => setToday(localToday())
    const timer = setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return today
}
