import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Db } from './shared/repository/db'
import { insertCoverage, insertJurisdiction, insertOrigin, insertSubject, testDb } from './testing'
import { callWebOp } from './web-ops'

const amounts = (total: number) => ({ total_yen: total })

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
  insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1.pdf', sha256: 'a'.repeat(64) })
  insertOrigin(sqlite, { origin_id: 'o3', title: '予算書', url: 'https://example.test/o3.pdf', document_kind: 'initial', sha256: 'c'.repeat(64) })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '国民健康保険事業会計', account_kind: '国民健康保険', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(70_000) })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'initial', account_name: '一般会計', origin_id: 'o3' })
  insertCoverage(sqlite, { jurisdiction_code: '131016', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(700_000) })
  insertCoverage(sqlite, { jurisdiction_code: '342076', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(10_000) })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '130001', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1', amounts: amounts(70_000) })
})

describe('歳出の根の額（list_expenditures）', () => {
  test('資料の会計すべてを、一般会計を先に、総額と款と出典つきで返す', async () => {
    insertSubject(sqlite, { subject_id: 'k2'.repeat(32), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'kan', code: '2', name: '総務費', amount_yen: 50_000, origin_id: 'o1' })
    insertSubject(sqlite, { subject_id: 'k1'.repeat(32), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'kan', code: '1', name: '議会費', amount_yen: 20_000, origin_id: 'o1' })
    insertSubject(sqlite, { subject_id: 'm1'.repeat(32), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'moku', code: '1', name: '議会費', amount_yen: 20_000 })
    const o1 = { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1.pdf', sha256: 'a'.repeat(64), format: 'pdf' }
    const kan = (subject_id: string, code: string, name: string, amount_yen: number) => ({ subject_id, code, name, amount_yen, page: null, origin_id: 'o1' })
    const v = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement' }
    const { expenditures } = await call('list_expenditures', v)
    const id = (account: string) => JSON.stringify([v.jurisdiction_code, v.fiscal_year, v.document_kind, account])
    expect(expenditures).toEqual([
      { expenditure_id: id('一般会計'), ...v, amendment_number: null, account_name: '一般会計', account_kind: '一般会計', total_yen: 70_000, kan: [kan('k1'.repeat(32), '1', '議会費', 20_000), kan('k2'.repeat(32), '2', '総務費', 50_000)], origins: [o1] },
      { expenditure_id: id('国民健康保険事業会計'), ...v, amendment_number: null, account_name: '国民健康保険事業会計', account_kind: '国民健康保険', total_yen: 0, kan: [], origins: [o1] },
    ])
  })
})
