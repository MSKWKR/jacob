import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { locale } from './lib/locale'
import { applySavedTheme } from './lib/theme'
import '@fontsource-variable/gabarito'
import './styles.css'

document.documentElement.lang = locale
applySavedTheme()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
