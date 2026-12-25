const STORAGE_KEY = 'jacob-language'
const saved = typeof window === 'undefined' ? null : window.localStorage.getItem(STORAGE_KEY)
export const locale = saved === 'zh-TW' || (saved !== 'en' && /^zh/i.test(navigator.language))
  ? 'zh-TW'
  : 'en'

export function t(english: string, traditionalChinese: string): string {
  return locale === 'zh-TW' ? traditionalChinese : english
}

export function changeLanguage(): void {
  window.localStorage.setItem(STORAGE_KEY, locale === 'zh-TW' ? 'en' : 'zh-TW')
  window.location.reload()
}

const categoryLabels: Record<string, string> = {
  Food: '飲食', Transportation: '交通', Clothes: '衣著', Electronics: '電子產品',
  Entertainment: '娛樂', Shopping: '購物', Housing: '居住', Utilities: '水電與通訊',
  Health: '健康醫療', Education: '教育', Other: '其他',
}

export function categoryLabel(category: string): string {
  return locale === 'zh-TW' && Object.hasOwn(categoryLabels, category)
    ? categoryLabels[category]
    : category
}
