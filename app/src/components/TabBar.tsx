import { useState, type CSSProperties, type KeyboardEvent } from 'react'
import { t } from '../lib/locale'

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

export function TabBar({
  tab,
  onSelect,
}: {
  tab: Tab
  onSelect: (tab: Tab) => void
}) {
  const [instant, setInstant] = useState(false)
  const activeIndex = Math.max(0, TABS.findIndex((item) => item.id === tab))

  function arrows(event: KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by) return
    const next = TABS[(activeIndex + by + TABS.length) % TABS.length]
    // Keyboard tab navigation stays instant — never animate high-frequency keyboard actions.
    setInstant(true)
    onSelect(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <div className="tabs" data-animated="true" role="tablist" onKeyDown={arrows}>
      <div className="tabs-track">
        <div
          className="tab-pill-slot"
          data-instant={instant ? 'true' : undefined}
          style={{ '--tab-index': activeIndex } as CSSProperties}
          aria-hidden="true"
        >
          <span className="tab-pill" />
          <span className="tab-pill-spacer">&nbsp;</span>
        </div>
        {TABS.map(({ id, label, path }) => (
          <button
            key={id}
            id={`tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls="panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => {
              setInstant(false)
              onSelect(id)
            }}
          >
            <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d={path} />
            </svg>
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}
