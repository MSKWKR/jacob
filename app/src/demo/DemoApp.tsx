import { useEffect, useRef, useState } from 'react'
import { Dashboard } from '../components/Dashboard'
import { ColorThemePicker } from '../components/ColorThemePicker'
import { DataFiles } from '../components/DataFiles'
import { Icon } from '../components/Icon'
import { SummaryView } from '../components/SummaryView'
import { TabBar, type Tab } from '../components/TabBar'
import { Wordmark } from '../components/Wordmark'
import { useIsMobile } from '../components/useIsMobile'
import { useToday } from '../components/useToday'
import { useUpdateButton } from '../components/useUpdateButton'
import { openDemoSession } from '../lib/firebaseAuth'
import { changeLanguage, t } from '../lib/locale'
import { getSettings } from '../lib/settings'
import { syncNow } from '../lib/sync'
import { getInitialTheme, setThemePreference, subscribeSystemTheme } from '../lib/theme'

// The demo build uses the in-browser API and its own IndexedDB. Seed only on first use.
async function prepareDemo() {
  if (!(await getSettings()).ledger) await openDemoSession()
  const result = await syncNow()
  if (result.status === 'error') throw new Error(result.message)
}

function Settings() {
  return (
    <div className="preferences">
      <section>
        <h2>{t('Demo ledger', '測試版帳本')}</h2>
        <p>{t(
          'Entries stay in this browser. Export a copy before clearing site data.',
          '資料只儲存在此瀏覽器中。清除網站資料前，請先匯出備份。',
        )}</p>
        <p>{t(
          'Photo recognition uses a sample result. You can edit the item before saving.',
          '照片辨識會顯示範例結果，儲存前可修改品項。',
        )}</p>
        <footer className="credits">{t('Made by MSKWKR', '由 MSKWKR 製作')}</footer>
      </section>
      <div className="preferences-stack">
        <ColorThemePicker />
        <DataFiles />
      </div>
    </div>
  )
}

function activeTab(): Tab {
  const hash = location.hash.slice(1)
  return hash === 'summary' || hash === 'settings' ? hash : 'entries'
}

export default function DemoApp() {
  const [tab, setTab] = useState(activeTab)
  const [theme, setTheme] = useState(getInitialTheme)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const opening = useRef<Promise<void> | null>(null)
  const scrollArea = useRef<HTMLDivElement>(null)
  const isMobile = useIsMobile()
  const today = useToday()
  const updateButton = useUpdateButton(isMobile)

  useEffect(() => {
    opening.current ??= prepareDemo()
    opening.current.then(() => setStatus('ready'), () => setStatus('error'))
  }, [])
  useEffect(() => subscribeSystemTheme(setTheme), [])
  useEffect(() => {
    function navigate() {
      setTab(activeTab())
      scrollArea.current?.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [])

  function select(next: Tab) {
    if (next !== tab) location.hash = next
  }

  const themeLabel = theme === 'dark'
    ? t('Switch to light mode', '切換為淺色模式')
    : t('Switch to dark mode', '切換為深色模式')
  return (
    <>
      <header>
        <div className="identity">
          <h1>
            <span className="sr-only">JACOB</span>
            <Wordmark />
            <span className="demo-label">{t('Demo', '測試版')}</span>
          </h1>
        </div>
        {!isMobile && <TabBar tab={tab} onSelect={select} />}
        <div className="tools">
          {!isMobile && updateButton}
          <button type="button" onClick={changeLanguage}>
            <Icon name="globe" />{t('繁體中文', 'English')}
          </button>
          <button type="button" className="icon-button" aria-label={themeLabel} title={themeLabel}
            onClick={() => {
              const next = theme === 'dark' ? 'light' : 'dark'
              setThemePreference(next)
              setTheme(next)
            }}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </div>
      </header>
      <div className="app-scroll" ref={scrollArea}>
        <main id="panel" role="tabpanel" aria-labelledby={`tab-${tab}`} aria-busy={status === 'loading'}>
          {status === 'error' && <div role="alert">
            <p>{t('Could not open browser storage.', '無法開啟瀏覽器儲存空間。')}</p>
            <button type="button" onClick={() => location.reload()}>{t('Try again', '重試')}</button>
          </div>}
          {status === 'ready' && (
            <>
              {tab === 'entries' && <Dashboard today={today} onSummary={() => select('summary')} />}
              {tab === 'summary' && <div className="overview"><SummaryView today={today} /></div>}
              {tab === 'settings' && isMobile && updateButton}
              {tab === 'settings' && <Settings />}
            </>
          )}
        </main>
      </div>
      {isMobile && <TabBar tab={tab} onSelect={select} />}
    </>
  )
}
