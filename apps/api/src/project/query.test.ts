import { describe, expect, test } from 'bun:test'
import type { Ctx } from '../shared/repository/db'
import { searchKeys, type SearchQuery } from '../shared/repository/search'
import { insertDetail, insertSubject, testDb, testId } from '../testing'
import { PROJECT_YEAR_SEARCH, PROJECT_YEAR_SEARCH_BY_LINE, PROJECT_YEAR_SEARCH_BY_YEAR_KEY, projectYearSearchOf, searchProjectYearKeys } from './query'

const { db, sqlite } = testDb()
const ctx = { db } as Ctx

const TOWNS = ['131016', '132039']
const YEARS = [2023, 2024]
const NAMES = ['防災対策', '保育園の運営', '道路の補修', '防災倉庫', '図書館']

const lineOf = (town: string, year: number, kind: string, n: number) => {
  const root = { jurisdiction_code: town, fiscal_year: year, document_kind: kind, account_name: n % 3 === 0 ? '国民健康保険' : '一般会計' }
  const kan = testId('kan', root, n % 2)
  const kou = testId('kou', root, n % 2)
  const moku = testId('moku', root, n % 2)
  if (!sqlite.query('SELECT 1 FROM expenditure_subject WHERE subject_id = ?').get(moku)) {
    insertSubject(sqlite, { ...root, subject_id: kan, level: 'kan', code: String(n % 2), name: `${kind}の款${n % 2}` })
    insertSubject(sqlite, { ...root, subject_id: kou, parent_subject_id: kan, level: 'kou', name: '項' })
    insertSubject(sqlite, { ...root, subject_id: moku, parent_subject_id: kou, level: 'moku', name: '目' })
  }
  const detail = testId('detail', root, n)
  insertDetail(sqlite, { ...root, detail_id: detail, subject_id: n % 5 === 0 ? kou : moku, name: `${NAMES[n % NAMES.length]}${kind === 'initial' ? '' : '（決算）'}`, amount_yen: n % 7 === 0 ? null : ((n * 37) % 11) * 1000 })
  insertDetail(sqlite, { ...root, detail_id: testId('setsu', root, n), subject_id: moku, breakdown: 'setsu', name: '防災の委託料', amount_yen: 999999 })
  return detail
}

for (const town of TOWNS)
  for (let n = 0; n < 24; n++) {
    const project = testId('project', town, n)
    sqlite
      .query('INSERT INTO project (project_id, jurisdiction_code, first_year, first_year_kind, last_year, last_year_kind, parent_project_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(project, town, 2023, n % 2 ? 'confirmed' : 'range_start', 2024, 'range_end', n % 4 === 3 ? testId('project', town, 0) : null)
    for (const year of YEARS) {
      const initial = n % 4 === 1 ? null : lineOf(town, year, 'initial', n)
      const settlement = n % 4 === 2 ? null : lineOf(town, year, 'settlement', n)
      sqlite
        .query('INSERT INTO project_year (project_year_id, project_id, fiscal_year, initial_expenditure_detail_id, settlement_expenditure_detail_id) VALUES (?, ?, ?, ?, ?)')
        .run(testId('year', project, year), project, year, initial, settlement)
    }
  }

const QUERIES: Partial<SearchQuery>[] = [
  {},
  { where: { display_name: { contains: '防災' } } },
  { where: { display_name: { suffix: '（決算）' } }, order_by: [{ column: 'settled_yen' }] },
  { where: { display_name: { not_eq: ['図書館'] } }, order_by: [{ column: 'display_name', desc: true }] },
  { where: { kan_name: { eq: ['initialの款1'] } }, order_by: [{ column: 'budget_yen', desc: true }] },
  { where: { moku_name: { is_null: true } }, order_by: [{ column: 'kan_name' }, { column: 'kou_name' }] },
  { where: { account_name: { eq: ['国民健康保険'] } }, order_by: [{ column: 'jurisdiction_code', desc: true }] },
  { where: { budget_yen: { is_null: true } }, order_by: [{ column: 'settled_yen', desc: true }] },
  { where: { budget_yen: { min: 3000 }, settled_yen: { max: 6000 } }, order_by: [{ column: 'budget_yen' }] },
  { where: { settled_yen: { is_null: true } } },
  { where: { settlement_expenditure_id: { is_null: false }, initial_expenditure_subject_id: { is_null: true } } },
  { where: { parent_project_id: { is_null: true }, first_year_kind: { eq: ['confirmed'] } }, order_by: [{ column: 'budget_yen', desc: true }] },
  { where: { jurisdiction_code: { prefix: '132' } }, order_by: [{ column: 'project_id' }, { column: 'fiscal_year', desc: true }] },
  { fiscal_year: { min: 2024, max: 2024 }, where: { last_year: { min: 2024 } }, order_by: [{ column: 'fiscal_year' }] },
]

type Find = (input: SearchQuery) => Promise<{ keys: string[]; next_page_token: string | null }>
const pages = (t: typeof PROJECT_YEAR_SEARCH, query: Partial<SearchQuery>) => pagesOf((input) => searchKeys(t, ctx, input), query)

async function pagesOf(find: Find, query: Partial<SearchQuery>) {
  const keys: string[][] = []
  let page_token: string | undefined
  do {
    const r = await find({ fiscal_year: { min: 2023, max: 2024 }, page_size: 17, page_token, ...query })
    keys.push(r.keys)
    page_token = r.next_page_token ?? undefined
  } while (page_token)
  return keys
}

describe('全国の事業の検索を、事業の行から始める', () => {
  for (const q of QUERIES)
    test(`事業から始めるのと同じ行を同じ順に返す ${JSON.stringify(q)}`, async () => {
      const byLine = await pages(PROJECT_YEAR_SEARCH_BY_LINE, q)
      expect(byLine.flat().length).toBeGreaterThan(0)
      expect(byLine).toEqual(await pages(PROJECT_YEAR_SEARCH, q))
    })

  test('絞り込みに使える列がすべて同じ値を返す', () => {
    const rows = (t: typeof PROJECT_YEAR_SEARCH) => sqlite.query(`SELECT ${t.selectList} FROM ${t.table} WHERE "fiscal_year" IN (2023, 2024) ORDER BY "project_year_id"`).all()
    expect(rows(PROJECT_YEAR_SEARCH_BY_LINE)).toEqual(rows(PROJECT_YEAR_SEARCH))
  })

  test('自治体・事業・年度の行を指した検索は、その ID から引く', () => {
    const of = (where: Record<string, unknown>, parent: [string, string] = ['-', '-']) => projectYearSearchOf({ fiscal_year: { min: 2024, max: 2024 }, page_size: 1, where } as SearchQuery, parent)
    expect(of({ display_name: { contains: '防災' } })).toBe(PROJECT_YEAR_SEARCH_BY_LINE)
    expect(of({ parent_project_id: { is_null: true } })).toBe(PROJECT_YEAR_SEARCH_BY_LINE)
    expect(of({}, ['132039', '-'])).toBe(PROJECT_YEAR_SEARCH)
    expect(of({}, ['-', testId('p')])).toBe(PROJECT_YEAR_SEARCH)
    for (const column of ['jurisdiction_code', 'project_id', 'parent_project_id']) expect(of({ [column]: { eq: ['x'] } })).toBe(PROJECT_YEAR_SEARCH)
    expect(of({ project_year_id: { eq: ['x'] } })).toBe(PROJECT_YEAR_SEARCH_BY_YEAR_KEY)
  })

  for (const column of ['budget_yen', 'settled_yen'])
    test(`${column} の大きい順は、額の無い行が続く最後の頁まで同じ順に返す`, async () => {
      const q = { order_by: [{ column, desc: true }] }
      expect(await pagesOf((input) => searchProjectYearKeys(ctx, input, ['-', '-']), q)).toEqual(await pages(PROJECT_YEAR_SEARCH, q))
    })
})
