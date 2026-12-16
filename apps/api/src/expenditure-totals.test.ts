import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Db } from './shared/repository/db'
import { insertCoverage, insertJurisdiction, insertOrigin, testDb } from './testing'
import { callWebOp } from './web-ops'

const AMOUNT_KEYS = ['total_yen', ...['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map((d) => `cofog_${d}_yen`), 'cofog_unclassified_yen']
const amounts = (total: number, c10: number, c09: number, rest: number) => ({ ...Object.fromEntries(AMOUNT_KEYS.map((k) => [k, 0])), total_yen: total, cofog_10_yen: c10, cofog_09_yen: c09, cofog_unclassified_yen: rest })
const NO_AMOUNTS = Object.fromEntries(AMOUNT_KEYS.map((k) => [k, null]))
const CODES = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10', 'unclassified']
const nested = (a: Record<string, number | null>) => ({ total_yen: a.total_yen, cofog: CODES.map((code) => ({ code, amount_yen: a[code === 'unclassified' ? 'cofog_unclassified_yen' : `cofog_${code}_yen`] })) })

let db: Db
let sqlite: Database
const call = async (name: string, input: Record<string, unknown>) => {
  const res = await callWebOp({ DB: db } as never, name, input)
  expect(res.ok).toBe(true)
  return (res as { value: Record<string, Record<string, unknown>[]> }).value
}

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertJurisdiction(sqlite, { jurisdiction_code: '131016', name: '千代田区' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132063', name: '府中市' })
  insertJurisdiction(sqlite, { jurisdiction_code: '342076', name: '府中市', prefecture_name: '広島県' })
  insertJurisdiction(sqlite, { jurisdiction_code: '130001', name: '東京都' })
  insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1.pdf', sha256: 'a' })
  insertOrigin(sqlite, { origin_id: 'o3', title: '予算書', url: 'https://example.test/o3.pdf', document_kind: 'initial', sha256: 'c' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '国民健康保険事業会計', account_kind: '国民健康保険', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(70_000, 40_000, 20_000, 10_000) })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'initial', account_name: '一般会計', origin_id: 'o3' })
  insertCoverage(sqlite, { jurisdiction_code: '131016', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(700_000, 400_000, 200_000, 100_000) })
  insertCoverage(sqlite, { jurisdiction_code: '342076', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(10_000, 0, 10_000, 0) })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '130001', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(70_000, 40_000, 20_000, 10_000) })
})

describe('歳出の根の額（list_expenditures）', () => {
  test('資料の会計すべてを、一般会計を先に、総額と分野ごとの額つきで返す', async () => {
    const v = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement' }
    const { expenditures } = await call('list_expenditures', v)
    const id = (account: string) => JSON.stringify([v.jurisdiction_code, v.fiscal_year, v.document_kind, account])
    expect(expenditures).toEqual([
      { expenditure_id: id('一般会計'), ...v, amendment_number: null, account_name: '一般会計', account_kind: '一般会計', ...nested(amounts(70_000, 40_000, 20_000, 10_000)) },
      { expenditure_id: id('国民健康保険事業会計'), ...v, amendment_number: null, account_name: '国民健康保険事業会計', account_kind: '国民健康保険', ...nested(NO_AMOUNTS) },
    ])
  })
})
