import categories from '../../../config/categories.json'
import { localToday } from './dates'
import { t } from './locale'
import type { Entry, PaymentMethod } from './types'

type Sample = [daysAgo: number, item: string, amount: number, category: string, method: PaymentMethod]

const samples: Sample[] = [
  [0, t('Chicken bento', '雞腿便當'), 120, 'Food', 'cash'],
  [0, t('MRT ride', '捷運'), 35, 'Transportation', 'card'],
  [0, t('Morning latte', '早晨拿鐵'), 85, 'Food', 'card'],
  [1, t('Canvas tote bag', '帆布袋'), 680, 'Shopping', 'card'],
  [1, t('Movie tickets', '電影票'), 560, 'Entertainment', 'card'],
  [1, t('Beef noodles', '牛肉麵'), 180, 'Food', 'cash'],
  [2, t('EasyCard top-up', '悠遊卡加值'), 500, 'Transportation', 'cash'],
  [2, t('Hot pot', '火鍋'), 760, 'Food', 'card'],
  [3, t('Bookshop', '書店'), 390, 'Shopping', 'cash'],
  [4, t('Night market', '夜市小吃'), 320, 'Food', 'cash'],
  [5, t('Concert ticket', '演唱會門票'), 1080, 'Entertainment', 'card'],
  [6, t('Train to Hualien', '花蓮火車票'), 450, 'Transportation', 'card'],
  [6, t('Lunch with friends', '朋友聚餐'), 1240, 'Food', 'card'],
  [7, t('Groceries', '超市採買'), 980, 'Food', 'card'],
  [8, t('Running shoes', '慢跑鞋'), 1850, 'Shopping', 'cod'],
  [9, t('Train to Taipei', '台北火車票'), 450, 'Transportation', 'card'],
  [10, t('Tea and pastries', '茶點'), 240, 'Food', 'cash'],
  [11, t('Taxi', '計程車'), 265, 'Transportation', 'cash'],
  [13, t('Birthday dinner', '生日晚餐'), 1560, 'Food', 'card'],
  [14, t('Phone bill', '手機費'), 599, 'Utilities', 'card'],
  [16, t('Museum admission', '博物館門票'), 250, 'Entertainment', 'cash'],
  [19, t('Fresh fruit', '水果'), 210, 'Food', 'cash'],
  [22, t('School supplies', '文具'), 285, 'Shopping', 'cash'],
  [25, t('Water bill', '水費'), 425, 'Utilities', 'card'],
  [28, t('Dinner', '晚餐'), 350, 'Food', 'cash'],
  [32, t('High speed rail', '高鐵車票'), 1490, 'Transportation', 'card'],
  [35, t('Farmers market', '農夫市集'), 650, 'Food', 'cash'],
  [40, t('Headphones', '耳機'), 2200, 'Electronics', 'card'],
]

function sampleEntries(rows = samples, firstId = 10): Entry[] {
  const now = new Date()
  return rows.map(([daysAgo, item, amount, category, payment_method], index) => {
    const day = new Date(now)
    day.setDate(now.getDate() - daysAgo)
    const occurred_on = localToday(day)
    const timestamp = new Date(day.getTime() - index * 1000).toISOString()
    return {
      id: `00000000-0000-4000-8000-${String(firstId + index).padStart(12, '0')}`,
      item, amount, category, payment_method, occurred_on, created_at: timestamp, updated_at: timestamp,
      status: 'ok', source: 'user', confidence: null, deleted: 0, dedupe_key: null,
    }
  })
}

export function sampleBackup(): Blob {
  const entries = sampleEntries([[0, '便利商店鮮奶', 65, 'Food', 'cash']], 3)
  return new Blob([JSON.stringify({ app: 'jacob', version: 1, entries, item_mappings: [] })], {
    type: 'application/json',
  })
}

export function sampleCsv(): Blob {
  const today = localToday()
  const lines = [
    '日期,收支,分類,品項,金額,帳戶',
    `${today},支出,早餐,蛋餅與豆漿,NT$75,現金`,
    `${today},支出,交通費,高鐵車票,1490,玉山信用卡`,
    `${today},支出,日常用品,衛生紙,220,現金`,
    `${today},收入,薪資,月薪,50000,銀行帳戶`,
  ]
  return new Blob([`\uFEFF${lines.join('\r\n')}\r\n`], { type: 'text/csv' })
}

/** The public Pages build keeps its changes in its own IndexedDB and has no network API. */
export function demoResponse(path: string, body: unknown): unknown {
  switch (path) {
    case '/api/v1/auth-config':
      return { apiKey: 'demo', authDomain: 'demo', projectId: 'demo' }
    case '/api/v1/session':
      return { ledger: 'demo', email: 'demo@jacob.local' }
    case '/api/v1/sync':
      return {
        cursor: 1,
        server_id: 'demo',
        full_resync: false,
        changes: { entries: (body as { since: number | null }).since === null ? sampleEntries() : [], item_mappings: [] },
        categories: categories.map(({ name }) => name),
      }
    case '/api/v1/classify':
      return { status: 'ok', category: 'Other', confidence: 0.5, source: 'jev' }
  }
  if (path.startsWith('/api/v1/photo-identify')) {
    return { status: 'named', name: path.includes('locale=en') ? 'Chicken Bento' : '雞腿便當' }
  }
  throw new Error('Unknown demo request')
}
