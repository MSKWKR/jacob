import { useState } from 'react'
import { colorThemes, findColorTheme, type ColorTheme } from '../lib/colorThemes'
import { t } from '../lib/locale'
import { getColorTheme, setColorThemePreference } from '../lib/theme'
import { Icon } from './Icon'
import { useIsMobile } from './useIsMobile'

export function ColorThemePicker() {
  const [selected, setSelected] = useState(getColorTheme)
  const isMobile = useIsMobile()
  const heading = <h2 id="color-theme-heading">{t('Color theme', '主題配色')}</h2>

  function choose(theme: ColorTheme) {
    setColorThemePreference(theme)
    setSelected(theme)
  }

  if (isMobile) {
    return (
      <section className="section-head">
        {heading}
        <select
          aria-labelledby="color-theme-heading"
          value={selected.id}
          onChange={(event) => choose(findColorTheme(event.target.value))}
        >
          {colorThemes.map((theme) => (
            <option key={theme.id} value={theme.id}>{t(theme.name, theme.zh)}</option>
          ))}
        </select>
      </section>
    )
  }

  return (
    <section aria-labelledby="color-theme-heading">
      <div className="section-head">
        {heading}
        <span>{t(selected.name, selected.zh)}</span>
      </div>
      <div className="color-themes" role="radiogroup" aria-labelledby="color-theme-heading">
        {colorThemes.map((theme) => {
          const name = t(theme.name, theme.zh)
          return (
            <label key={theme.id} title={name}>
              <input
                type="radio"
                name="color-theme"
                value={theme.id}
                aria-label={name}
                checked={selected.id === theme.id}
                onChange={() => choose(theme)}
              />
              <span data-color-theme={theme.id}>
                {selected.id === theme.id && <Icon name="check" />}
              </span>
            </label>
          )
        })}
      </div>
    </section>
  )
}
