import type { KeyboardEvent } from 'react'
import { t } from '../lib/locale'

export type Tab = 'entries' | 'summary' | 'settings'

const TABS: { id: Tab; label: string; path: string }[] = [
  { id: 'entries', label: t('Entries', '記帳'), path: 'M5 3.5h14v17l-2.3-1.6-2.4 1.6-2.3-1.6-2.3 1.6-2.4-1.6L5 20.5zM9 8.5h6M9 12.5h6' },
  { id: 'summary', label: t('Summary', '統計'), path: 'M4 20v-7m8 7V4m8 16V9' },
  {
    id: 'settings',
    label: t('Settings', '設定'),
    path: 'M10 2h4l.6 2.4 2.4 1.4 2.5-.6 2 3.5-1.9 1.8v3l1.9 1.8-2 3.5-2.5-.6-2.4 1.4L14 22h-4l-.6-2.4L7 18.2l-2.5.6-2-3.5 1.9-1.8v-3L2.5 8.7l2-3.5 2.5.6 2.4-1.4ZM15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 0 1 6.6 0Z',
  },
]

export function TabBar({
  tab,
  onSelect,
}: {
  tab: Tab
  onSelect: (tab: Tab) => void
}) {
  const activeIndex = Math.max(0, TABS.findIndex((item) => item.id === tab))

  function arrows(event: KeyboardEvent<HTMLDivElement>) {
    const by = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!by) return
    const next = TABS[(activeIndex + by + TABS.length) % TABS.length]
    onSelect(next.id)
    document.getElementById(`tab-${next.id}`)?.focus()
  }

  return (
    <div className="tabs" role="tablist" onKeyDown={arrows}>
      <div className="tabs-track">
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
    </div>
  )
}
