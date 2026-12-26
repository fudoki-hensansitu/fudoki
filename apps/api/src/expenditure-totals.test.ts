import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { Db } from './shared/repository/db'
import { testId, insertCoverage, insertJurisdiction, insertOrigin, insertSubject, testDb } from './testing'
import { tools } from './tools'

const amounts = (total: number) => ({ total_yen: total })

let db: Db
let sqlite: Database
const call = async (name: string, input: Record<string, unknown>) => {
  const tool = tools.find((t) => t.name === name)!
  return tool.output.parse(await tool.run({ db, assembly: db }, tool.input.parse(input))) as Record<string, Record<string, unknown>[]>
}

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertJurisdiction(sqlite, { jurisdiction_code: '131016', name: '千代田区' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132063', name: '府中市' })
  insertJurisdiction(sqlite, { jurisdiction_code: '342076', name: '府中市', prefecture_name: '広島県' })
  insertJurisdiction(sqlite, { jurisdiction_code: '130001', name: '東京都' })
  insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1.pdf', url_unavailable_since: '2026-12-26', sha256: 'a'.repeat(64) })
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
  test('資料の会計すべてを、一般会計を先に、総額と出典つきで返し、款の和が総額', async () => {
    insertSubject(sqlite, { subject_id: testId('k2'), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'kan', code: '2', name: '総務費', amount_yen: 50_000, origin_id: 'o1' })
    insertSubject(sqlite, { subject_id: testId('k1'), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'kan', code: '1', name: '議会費', amount_yen: 20_000, origin_id: 'o1' })
    insertSubject(sqlite, { subject_id: testId('m1'), parent_subject_id: testId('k1'), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'moku', code: '1', name: '議会費', amount_yen: 20_000 })
    insertSubject(sqlite, { subject_id: testId('m2'), parent_subject_id: testId('k2'), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '一般会計', level: 'moku', code: '1', name: '総務管理費', amount_yen: 50_000 })
    const o1 = { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1.pdf', url_unavailable_since: '2026-12-26', sha256: 'a'.repeat(64), format: 'pdf' }
    const v = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement' }
    const { expenditures = [] } = await call('list_expenditures', { parent: `jurisdictions/${v.jurisdiction_code}`, fiscal_year: v.fiscal_year, document_kind: v.document_kind })
    const name = (account: string) => `jurisdictions/${v.jurisdiction_code}/expenditures/${testId(v.jurisdiction_code, v.fiscal_year, v.document_kind, account)}`
    const { fiscal_year, document_kind } = v
    expect(expenditures).toEqual([
      { name: name('一般会計'), fiscal_year, document_kind, account_name: '一般会計', account_kind: '一般会計', total_yen: 70_000, origins: [o1] },
      { name: name('国民健康保険事業会計'), fiscal_year, document_kind, account_name: '国民健康保険事業会計', account_kind: '国民健康保険', total_yen: 0, origins: [o1] },
    ])
    const { subjects = [] } = await call('list_expenditure_subjects', { parent: name('一般会計'), level: 'kan' })
    expect(subjects.map((s) => [s.code, s.display_name, s.amount_yen])).toEqual([['1', '議会費', 20_000], ['2', '総務費', 50_000]])
    expect(subjects.reduce((sum, s) => sum + (s.amount_yen as number), 0)).toBe(expenditures[0]!.total_yen as number)
  })
})
