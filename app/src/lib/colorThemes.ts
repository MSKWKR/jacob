// These IDs also select the corresponding palette in colorThemes.css.
export const colorThemes = [
  { id: 'default', name: 'Default', zh: '預設' },
  { id: 'absinthe', name: 'Absinthe', zh: '苦艾綠' },
  { id: 'citrus', name: 'Citrus', zh: '柑橘' },
  { id: 'lime', name: 'Lime', zh: '萊姆' },
  { id: 'mint', name: 'Mint', zh: '薄荷' },
  { id: 'reef', name: 'Reef', zh: '珊瑚礁' },
  { id: 'lagoon', name: 'Lagoon', zh: '潟湖' },
  { id: 'horizon', name: 'Horizon', zh: '地平線' },
  { id: 'sky', name: 'Sky', zh: '晴空' },
  { id: 'blush', name: 'Blush', zh: '粉霞' },
  { id: 'neon', name: 'Neon', zh: '霓虹' },
  { id: 'ultraviolet', name: 'Ultraviolet', zh: '紫外光' },
  { id: 'candy', name: 'Candy', zh: '糖果' },
  { id: 'peach', name: 'Peach', zh: '蜜桃' },
  { id: 'orchid', name: 'Orchid', zh: '蘭花' },
  { id: 'rose', name: 'Rose', zh: '玫瑰' },
  { id: 'dusk', name: 'Dusk', zh: '暮色' },
  { id: 'sunset', name: 'Sunset', zh: '夕陽' },
  { id: 'amber', name: 'Amber', zh: '琥珀' },
  { id: 'tangerine', name: 'Tangerine', zh: '橘子' },
  { id: 'ember', name: 'Ember', zh: '餘燼' },
]

export type ColorTheme = typeof colorThemes[number]
export const defaultColorTheme = colorThemes[0]

export function findColorTheme(id: string | null | undefined): ColorTheme {
  return colorThemes.find((theme) => theme.id === id) ?? defaultColorTheme
}
