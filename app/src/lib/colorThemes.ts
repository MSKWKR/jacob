// These IDs also select the corresponding palette in colorThemes.css.
export interface ColorTheme {
  id: string
  name: string
  zh: string
  special?: true
}

export const colorThemes: readonly ColorTheme[] = [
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
  { id: 'graphite', name: 'Graphite', zh: '石墨' },
  { id: 'slate', name: 'Slate', zh: '板岩' },
  { id: 'matcha', name: 'Matcha', zh: '抹茶' },
  { id: 'sand', name: 'Sand', zh: '暖沙' },
  { id: 'espresso', name: 'Espresso', zh: '深焙' },
  { id: 'terracotta', name: 'Terracotta', zh: '赤陶' },
  { id: 'merlot', name: 'Merlot', zh: '酒紅' },
  // Special patterned pop-culture themes (row 5 in the desktop swatch grid).
  { id: 'red-wave', name: 'Felix', zh: '波紋', special: true },
  { id: 'eva-01', name: 'EVA', zh: '初號', special: true },
  { id: 'gundam', name: 'Mech', zh: '鋼彈', special: true },
  { id: 'night-city', name: 'Cyberpunk', zh: '夜城', special: true },
  { id: 'metal-gear', name: 'Snake', zh: '諜影', special: true },
  { id: 'anya', name: 'Anya', zh: '安妮亞', special: true },
  { id: 'reze', name: 'Reze', zh: '蕾潔', special: true },
]

export const defaultColorTheme = colorThemes[0]

export function findColorTheme(id: string | null | undefined): ColorTheme {
  return colorThemes.find((theme) => theme.id === id) ?? defaultColorTheme
}
