import { categoryLabel, t } from '../lib/locale'
import type { ComponentProps } from 'react'

/** A current category that is no longer offered stays listed, so it is never changed silently. */
export function CategorySelect({
  categories,
  current,
  value,
  onPick,
  ...rest
}: {
  categories: string[]
  current: string | null
  value: string
  onPick: (category: string) => void
} & Omit<ComponentProps<'select'>, 'value' | 'onChange'>) {
  const options =
    current === null || categories.includes(current) ? categories : [current, ...categories]
  return (
    <select {...rest} value={value} onChange={(e) => onPick(e.target.value)}>
      {value === '' && (
        <option value="" disabled>
          {t('Not set', '未設定')}
        </option>
      )}
      {options.map((name) => (
        <option key={categoryLabel(name)} value={categoryLabel(name)}>
          {categoryLabel(name)}
        </option>
      ))}
    </select>
  )
}
