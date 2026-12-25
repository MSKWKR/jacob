import { expect, it } from 'vitest'
import { spokenPrice } from './speech'

it.each([
  ['雞腿便當九十元', '雞腿便當 90'],
  ['早餐兩百零五塊錢', '早餐 205'],
  ['買菜一百二塊', '買菜 120'],
  ['咖啡三十五點五元', '咖啡 35.5'],
  ['手機一萬兩千元', '手機 12000'],
  ['早餐95塊錢', '早餐95'],
  ['coffee 25 dollars', 'coffee 25'],
  ['三明治', '三明治'],
])('normalizes a spoken price in %s', (spoken, draft) => {
  expect(spokenPrice(spoken)).toBe(draft)
})
