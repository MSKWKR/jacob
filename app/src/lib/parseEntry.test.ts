import { describe, expect, it } from 'vitest'
import { parseEntry } from './parseEntry'

describe('parseEntry', () => {
  it.each([
    ['chicken bento 90', 'chicken bento', 90],
    ['90 chicken bento', 'chicken bento', 90],
    ['雞腿便當90', '雞腿便當', 90],
    ['雞腿便當 90元', '雞腿便當', 90],
    ['雞腿便當 90塊', '雞腿便當', 90],
    ['雞腿便當90圓', '雞腿便當', 90],
    ['7-11 coffee 45', '7-11 coffee', 45],
    ['coffee 2 shots 90', 'coffee 2 shots', 90],
    ['NT$1,200 shoes', 'shoes', 1200],
    ['shoes $1,200.5', 'shoes', 1200.5],
    ['tea 12.5', 'tea', 12.5],
    ['ＣＯＦＦＥＥ　４５', 'ＣＯＦＦＥＥ', 45],
    ['珍珠奶茶（大杯）60', '珍珠奶茶（大杯）', 60],
    ['７－１１ 咖啡 ４５元', '７－１１ 咖啡', 45],
    ['  apple   pie 30  ', 'apple   pie', 30],
  ])('%s', (text, item, amount) => {
    expect(parseEntry(text)).toEqual({ item, amount })
  })

  it.each([
    '7-11',
    '７－１１',
    'iphone17',
    '牛奶 2瓶',
    '90',
    'free 0',
    '',
    '   ',
    'US$90',
    'thing 1,20',
    'car 1000000000',
    'coffee 90abc',
  ])('rejects %j', (text) => {
    expect(parseEntry(text)).toBeNull()
  })
})
