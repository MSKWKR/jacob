import { t } from '../lib/locale'
import type { KeyboardEvent } from 'react'

export type Tab = 'entries' | 'summary' | 'settings'

const TABS: { id: Tab; label: string; path: string }[] = [
  { id: 'entries', label: t('Entries', '記帳'), path: 'M5 3.5h14v17l-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6-2.4-1.6L5 20.5zM9 8.5h6M9 12.5h6' },
  { id: 'summary', label: t('Summary', '統計'), path: 'M4 5h16v14H4zM12.5 5v14M12.5 11.5H20' },
  {
    id: 'settings',
    label: t('Settings', '設定'),
    path: 'M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4',
  },
]

export function TabBar({ tab, onSelect }: { tab: Tab; onSelect: (tab: Tab) => void }) {
  function arrows(event: KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by) return
    const next = TABS[(TABS.findIndex((t) => t.id === tab) + by + TABS.length) % TABS.length]
    onSelect(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <div className="tabs" role="tablist" onKeyDown={arrows}>
      {TABS.map(({ id, label, path }) => (
        <button
          key={id}
          id={`tab-${id}`}
          type="button"
          role="tab"
          aria-selected={tab === id}
          aria-controls="panel"
          tabIndex={tab === id ? 0 : -1}
          onClick={() => onSelect(id)}
        >
          <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d={path} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  )
}
