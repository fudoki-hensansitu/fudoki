import { describe, expect, test } from 'bun:test'
import type { Ctx } from '../shared/repository/db'
import { MAX_SEARCH_BINDS } from '../shared/domain'
import { WALKS } from '../shared/repository/ordered'
import { buildWhere, countBinds, type SearchQuery } from '../shared/repository/search'
import { insertDetail, insertSubject, testDb, testId } from '../testing'
import { PROJECT_YEAR_SEARCH, PROJECT_YEAR_SEARCH_BY_LINE, PROJECT_YEAR_SEARCH_BY_SUBJECT, PROJECT_YEAR_SEARCH_BY_YEAR_KEY, PROJECT_YEARS_BY_AMOUNT, projectYearSearchOf, searchProjectYearKeys } from './query'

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

const WHERES: Pick<SearchQuery, 'where'>[] = [
  {},
  { where: { display_name: { contains: '防災' } } },
  { where: { display_name: { suffix: '（決算）' } } },
  { where: { display_name: { not_eq: ['図書館'] } } },
  { where: { kan_name: { eq: ['initialの款1'] } } },
  { where: { moku_name: { is_null: true } } },
  { where: { kan_name: { eq: ['settlementの款1'] }, account_name: { eq: ['一般会計'] } } },
  { where: { kan_name: { eq: ['initialの款1'] }, display_name: { contains: '防災' } } },
  { where: { account_name: { eq: ['国民健康保険'] } } },
  { where: { budget_yen: { is_null: true } } },
  { where: { settled_yen: { is_null: true } } },
  { where: { budget_yen: { min: 3000 }, settled_yen: { max: 6000 } } },
  { where: { budget_yen: { max: 4000 } } },
  { where: { settlement_expenditure_id: { is_null: false }, initial_expenditure_subject_id: { is_null: true } } },
  { where: { parent_project_id: { is_null: true }, first_year_kind: { eq: ['confirmed'] } } },
  { where: { jurisdiction_code: { prefix: '132' } } },
  { where: { last_year: { min: 2024 } } },
]
const ORDERS: SearchQuery['order_by'][] = [undefined, ...['budget_yen', 'settled_yen'].flatMap((column) => [[{ column, desc: true }], [{ column }]])]
const walksOf = (minRows: number) => ({ id: { minRows, rowsPerResult: 0 }, amount: { minRows, rowsPerResult: 0 } })
const LENGTHS = [WALKS, walksOf(0), walksOf(20), walksOf(45)]

const years = { min: 2023, max: 2024 }
type Row = Record<string, string | number | null>

function expected({ where, order_by }: Partial<SearchQuery>) {
  const w = buildWhere(PROJECT_YEAR_SEARCH, undefined, years, where)
  const rows = sqlite.query(`SELECT * FROM ${PROJECT_YEAR_SEARCH.table} WHERE ${w.sql}`).all(...(w.params as never[])) as Row[]
  const { column, desc } = order_by?.[0] ?? {}
  const compare = (a: Row, b: Row, keys: string[]) => keys.map((k) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0)).find((c) => c !== 0) ?? 0
  const sorted = (found: Row[], keys: string[]) => found.sort((a, b) => compare(a, b, keys) * (desc ? -1 : 1)).map((r) => r.project_year_id)
  if (!column) return sorted(rows, ['project_year_id'])
  const line = column === 'budget_yen' ? 'initial_expenditure_id' : 'settlement_expenditure_id'
  return [...sorted(rows.filter((r) => r[column] !== null), [column, line, 'project_year_id']), ...sorted(rows.filter((r) => r[column] === null), ['project_year_id'])]
}

async function pages(query: Partial<SearchQuery>, parent: [string, string], walks = WALKS) {
  const keys: string[][] = []
  let page_token: string | undefined
  do {
    const r = await searchProjectYearKeys(ctx, { fiscal_year: years, page_size: 7, page_token, ...query }, parent, walks)
    keys.push(r.keys)
    page_token = r.next_page_token ?? undefined
  } while (page_token)
  return keys
}

describe('事業の検索', () => {
  for (const { where } of WHERES)
    test(`どの並びでも、最後のページまで同じ行を1回ずつ順に返す ${JSON.stringify(where)}`, async () => {
      for (const order_by of ORDERS) {
        const want = expected({ where, order_by })
        expect(want.length).toBeGreaterThan(0)
        for (const walks of LENGTHS) {
          const got = await pages({ where, order_by }, ['-', '-'], walks)
          expect(got.flat()).toEqual(want as string[])
          expect(got.slice(0, -1).every((p) => p.length === 7)).toBe(true)
        }
      }
    })

  test('自治体を指した検索も同じ並びで返す', async () => {
    for (const order_by of ORDERS)
      expect((await pages({ order_by }, ['132039', '-'])).flat()).toEqual(expected({ where: { jurisdiction_code: { eq: ['132039'] } }, order_by }) as string[])
  })

  test('絞り込みに使える列は、どこから引いても同じ値を返す', () => {
    const rows = (t: typeof PROJECT_YEAR_SEARCH, where = '1 = 1') => sqlite.query(`SELECT ${t.selectList} FROM ${t.table} WHERE "fiscal_year" IN (2023, 2024) AND ${where} ORDER BY "project_year_id"`).all()
    expect(rows(PROJECT_YEAR_SEARCH_BY_LINE)).toEqual(rows(PROJECT_YEAR_SEARCH))
    expect(rows(PROJECT_YEAR_SEARCH_BY_SUBJECT)).toEqual(rows(PROJECT_YEAR_SEARCH))
    expect(rows(PROJECT_YEAR_SEARCH_BY_YEAR_KEY)).toEqual(rows(PROJECT_YEAR_SEARCH))
    for (const amount of ['budget_yen', 'settled_yen'] as const) expect(rows(PROJECT_YEARS_BY_AMOUNT[amount])).toEqual(rows(PROJECT_YEAR_SEARCH, `"${amount}" IS NOT NULL`))
  })

  test('大量に当たる検索は、当たった行を数えずに1ページで止まる', async () => {
    const seen: string[] = []
    const counted = { db: { prepare: (sql: string) => (seen.push(sql), db.prepare(sql)) } } as Ctx
    for (const order_by of ORDERS) {
      seen.length = 0
      await searchProjectYearKeys(counted, { fiscal_year: years, page_size: 7, where: { display_name: { not_eq: ['図書館'] } }, order_by }, ['-', '-'])
      expect(seen.length).toBe(1)
      expect(seen[0]).not.toContain(PROJECT_YEAR_SEARCH_BY_LINE.table)
    }
  })

  test('条件を上限まで付けた検索の続きでも、bind は D1 の上限（100個）に収まる', async () => {
    let most = 0
    const counted = { db: { prepare: (sql: string) => ({ bind: (...params: unknown[]) => ((most = Math.max(most, params.length)), db.prepare(sql).bind(...params)) }) } } as Ctx
    const fiscal_year = { min: 2020, max: 2024 }
    const where = { display_name: { not_eq: Array.from({ length: MAX_SEARCH_BINDS - 7 }, (_, i) => `無い${i}`) }, budget_yen: { min: 0 } }
    expect(countBinds(fiscal_year, where)).toBe(MAX_SEARCH_BINDS)
    for (const parent of [['-', '-'], ['132039', '-']] as [string, string][]) {
      const q: SearchQuery = { fiscal_year, page_size: 7, where, order_by: [{ column: 'budget_yen', desc: true }] }
      const { next_page_token } = await searchProjectYearKeys(counted, q, parent)
      expect((await searchProjectYearKeys(counted, { ...q, page_token: next_page_token! }, parent)).keys.length).toBe(7)
    }
    expect(most).toBeLessThanOrEqual(100)
  })

  test('別の検索・別の並び・壊れた続きの token は受けない', async () => {
    const q: SearchQuery = { fiscal_year: years, page_size: 7, order_by: [{ column: 'budget_yen', desc: true }] }
    const { next_page_token } = await searchProjectYearKeys(ctx, q, ['-', '-'])
    const token = JSON.parse(atob(next_page_token!.replaceAll('-', '+').replaceAll('_', '/')))
    const encode = (k: unknown) => btoa(JSON.stringify({ ...token, k })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    const next = (page_token: string, over: Partial<SearchQuery> = {}, parent: [string, string] = ['-', '-']) => searchProjectYearKeys(ctx, { ...q, ...over, page_token }, parent)
    expect((await next(encode(token.k))).keys.length).toBe(7)
    await expect(next(next_page_token!, { order_by: undefined })).rejects.toThrow('page_token')
    await expect(next(next_page_token!, {}, ['132039', '-'])).rejects.toThrow('page_token')
    for (const k of [undefined, [], ['x'], [1, 'x', { a: 1 }], [1.5, 'x', 'y'], 'xyz']) await expect(next(encode(k))).rejects.toThrow('page_token')
  })

  test('自治体・事業・年度の行を指した検索は、その ID から引く', () => {
    const of = (where: Record<string, unknown>, parent: [string, string] = ['-', '-']) => projectYearSearchOf({ fiscal_year: { min: 2024, max: 2024 }, page_size: 1, where } as SearchQuery, parent)
    expect(of({ display_name: { contains: '防災' } })).toBe(PROJECT_YEAR_SEARCH_BY_LINE)
    expect(of({ parent_project_id: { is_null: true } })).toBe(PROJECT_YEAR_SEARCH_BY_LINE)
    expect(of({ kan_name: { eq: ['総務費'] } })).toBe(PROJECT_YEAR_SEARCH_BY_SUBJECT)
    expect(of({ kan_name: { eq: ['総務費'] }, display_name: { contains: '防災' } })).toBe(PROJECT_YEAR_SEARCH_BY_LINE)
    expect(of({ kan_name: { eq: ['総務費'] } }, ['132039', '-'])).toBe(PROJECT_YEAR_SEARCH)
    expect(of({}, ['132039', '-'])).toBe(PROJECT_YEAR_SEARCH)
    expect(of({}, ['-', testId('p')])).toBe(PROJECT_YEAR_SEARCH)
    for (const column of ['jurisdiction_code', 'project_id', 'parent_project_id']) expect(of({ [column]: { eq: ['x'] } })).toBe(PROJECT_YEAR_SEARCH)
    expect(of({ project_year_id: { eq: ['x'] } })).toBe(PROJECT_YEAR_SEARCH_BY_YEAR_KEY)
  })
})
