import categories from '../../../config/categories.json'
import { localToday } from './dates'
import type { Entry } from './types'

function sampleEntries(
  samples = [
    { id: '00000000-0000-4000-8000-000000000001', item: '雞腿便當', amount: 90, category: 'Food' },
    { id: '00000000-0000-4000-8000-000000000002', item: '捷運', amount: 25, category: 'Transportation' },
  ],
): Entry[] {
  const occurred_on = localToday()
  const timestamp = `${occurred_on}T00:00:00.000Z`
  return samples.map((entry) => ({
    ...entry, occurred_on, created_at: timestamp, updated_at: timestamp,
    status: 'ok', source: 'user', payment_method: 'cash', confidence: null, deleted: 0, dedupe_key: null,
  }))
}

export function sampleBackup(): Blob {
  const entries = sampleEntries([
    { id: '00000000-0000-4000-8000-000000000003', item: '便利商店鮮奶', amount: 65, category: 'Food' },
  ])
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
      return { status: 'needs_review', category: 'Other', confidence: 0.5, source: 'jev' }
  }
  if (path.startsWith('/api/v1/photo-identify')) {
    return { status: 'named', name: path.includes('locale=en') ? 'Chicken Bento' : '雞腿便當' }
  }
  throw new Error('Unknown demo request')
}
