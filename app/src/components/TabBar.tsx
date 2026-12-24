import type { KeyboardEvent } from 'react'

export type Tab = 'entries' | 'summary' | 'settings'

const TABS: { id: Tab; label: string; path: string }[] = [
  { id: 'entries', label: 'Entries', path: 'M4 6h16M4 12h16M4 18h10' },
  { id: 'summary', label: 'Summary', path: 'M4 5h16v4H4zM4 15h10v4H4z' },
  {
    id: 'settings',
    label: 'Settings',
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
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d={path} />
          </svg>
          {label}
        </button>
      ))}
    </div>
  )
}
