import { describe, expect, test } from 'bun:test'
import { MAX_SEARCH_BINDS } from '../shared/domain'
import type { Ctx } from '../shared/repository/db'
import { buildWhere, countBinds, type SearchQuery } from '../shared/repository/search'
import { DETAIL_WALKS, searchLines } from '../shared/repository/tree'
import { insertDetail, insertOrigin, insertSubject, testDb, testId } from '../testing'
import { EXPENDITURE } from './repository'

const { db, sqlite } = testDb()
const ctx = { db } as Ctx
const NAMES = ['防災対策事業', '保育園の運営', '道路の補修事業', '防災倉庫']

sqlite.query(`INSERT OR IGNORE INTO expenditure_setsu (expenditure_setsu_id, name) VALUES ('setsu-12', '委託料')`).run()
const setsuId = (sqlite.query(`SELECT expenditure_setsu_id AS id FROM expenditure_setsu WHERE name = '委託料'`).get() as { id: string }).id
for (const town of ['131016', '132039'])
  for (const fiscal_year of [2023, 2024])
    for (const document_kind of ['initial', 'settlement']) {
      const root = { jurisdiction_code: town, fiscal_year, document_kind, account_name: '一般会計' }
      const origin_id = testId('origin', root)
      insertOrigin(sqlite, { ...root, origin_id, title: '予算書', url: 'https://example.jp/a.pdf', sha256: '0'.repeat(64) })
      for (const k of [0, 1]) insertSubject(sqlite, { ...root, subject_id: testId('kan', root, k), level: 'kan', code: String(k), name: `款${k}`, origin_id })
      for (let n = 0; n < 24; n++) {
        const setsu = n % 3 === 0
        insertDetail(sqlite, {
          ...root, detail_id: testId('detail', root, n), subject_id: testId('kan', root, n % 2), origin_id,
          breakdown: setsu ? 'setsu' : 'project', name: setsu ? '委託費' : NAMES[n % 4]!, expenditure_setsu_id: setsu && n % 2 === 0 ? setsuId : null,
          amount_yen: n % 7 === 0 ? null : ((n * 37) % 5) * 1000,
        })
      }
    }

const WHERES: SearchQuery['where'][] = [
  undefined,
  { display_name: { contains: '事業' } },
  { display_name: { contains: '防災' }, breakdown: { eq: ['project'] } },
  { setsu: { eq: ['委託料'] } },
  { setsu: { is_null: true } },
  { breakdown: { eq: ['setsu'] } },
  { kan_name: { eq: ['款1'] } },
  { kan_name: { eq: ['款1'] }, breakdown: { eq: ['setsu'] } },
  { kan_code: { not_eq: ['1'] }, setsu: { eq: ['委託料'] } },
  { kan_name: { eq: ['款1'] }, display_name: { contains: '防災' } },
  { moku_name: { is_null: true }, amount_yen: { min: 1000 } },
  { amount_yen: { is_null: true } },
  { amount_yen: { min: 1000, max: 3000 } },
  { jurisdiction_code: { prefix: '132' } },
]
const ORDERS: SearchQuery['order_by'][] = [undefined, [{ column: 'amount_yen', desc: true }], [{ column: 'amount_yen' }]]
const walksOf = (minRows: number) => ({ id: { minRows, rowsPerResult: 0 }, amount: { minRows, rowsPerResult: 0 } })
const LENGTHS = [DETAIL_WALKS, ...[0, 20, 60].map((n) => ({ indexed: walksOf(n), scanned: walksOf(n) }))]
const base = { document_kind: 'initial', fiscal_year: { min: 2023, max: 2024 }, page_size: 5 }

type Row = Record<string, string | number | null>
function expected(where: SearchQuery['where'], order_by: SearchQuery['order_by']) {
  const t = EXPENDITURE.details
  const w = buildWhere(t, base.document_kind, base.fiscal_year, where)
  const rows = sqlite.query(`SELECT * FROM ${t.table} WHERE ${w.sql}`).all(...(w.params as never[])) as Row[]
  const sign = order_by?.[0]?.desc ? -1 : 1
  const sorted = (found: Row[], keys: string[]) => found.sort((a, b) => sign * (keys.map((k) => (a[k]! < b[k]! ? -1 : a[k]! > b[k]! ? 1 : 0)).find((c) => c !== 0) ?? 0)).map((r) => r.detail_id)
  if (!order_by) return sorted(rows, ['detail_id'])
  return [...sorted(rows.filter((r) => r.amount_yen !== null), ['amount_yen', 'expenditure_id', 'detail_id']), ...sorted(rows.filter((r) => r.amount_yen === null), ['detail_id'])]
}

async function pages(query: Partial<SearchQuery>, parent: [string, string], walks = DETAIL_WALKS) {
  const found: unknown[] = []
  let page_token: string | undefined
  do {
    const r = await searchLines(ctx, EXPENDITURE, 'details', { ...base, page_token, ...query }, parent, walks)
    expect(new Set(r.origins.map((o) => o.origin_id))).toEqual(new Set(r.rows.map((x) => x.origin_id as string)))
    found.push(...r.rows.map((x) => x.detail_id))
    page_token = r.next_page_token ?? undefined
    if (page_token) expect(r.rows.length).toBe(base.page_size)
  } while (page_token)
  return found
}

describe('歳出の内訳の検索', () => {
  for (const where of WHERES)
    test(`どの並びでも、最後のページまで同じ行を1回ずつ順に返す ${JSON.stringify(where)}`, async () => {
      for (const order_by of ORDERS) {
        const want = expected(where, order_by)
        expect(want.length).toBeGreaterThan(0)
        for (const walks of LENGTHS) expect(await pages({ where, order_by }, ['-', '-'], walks)).toEqual(want)
      }
    })

  test('自治体を指した検索も同じ並びで返す', async () => {
    for (const order_by of ORDERS) expect(await pages({ order_by }, ['132039', '-'])).toEqual(expected({ jurisdiction_code: { eq: ['132039'] } }, order_by))
  })

  test('款項目で絞る検索は、自治体・歳出・科目・内訳を指しても同じ行を返す', async () => {
    const { detail_id, subject_id, expenditure_id } = sqlite.query(`SELECT * FROM ${EXPENDITURE.details.table} WHERE kan_name = '款1' AND jurisdiction_code = '132039' AND document_kind = 'initial' LIMIT 1`).get() as Record<string, string>
    const kan_name = { eq: ['款1'] }
    for (const [column, id] of Object.entries({ detail_id, subject_id, expenditure_id })) {
      const where = { kan_name, [column]: { eq: [id] } }
      for (const order_by of ORDERS) expect(await pages({ where, order_by }, ['-', '-'])).toEqual(expected(where, order_by))
    }
    const town = expected({ kan_name, jurisdiction_code: { eq: ['132039'] } }, undefined)
    expect(await pages({ where: { kan_name } }, ['132039', '-'])).toEqual(town)
    expect(await pages({ where: { kan_name } }, ['132039', expenditure_id!])).toEqual(expected({ kan_name, expenditure_id: { eq: [expenditure_id] } }, undefined))
  })

  test('大量に当たる検索は1文で終わり、条件を上限まで付けた続きでも bind は D1 の上限（100個）に収まる', async () => {
    const seen: number[] = []
    const counted = { db: { prepare: (sql: string) => ({ bind: (...params: unknown[]) => (seen.push(params.length), db.prepare(sql).bind(...params)) }) } } as Ctx
    const where = { display_name: { not_eq: Array.from({ length: MAX_SEARCH_BINDS - 4 }, (_, i) => `無い${i}`) }, amount_yen: { min: 0 } }
    expect(countBinds(base.fiscal_year, where)).toBe(MAX_SEARCH_BINDS)
    const q: SearchQuery = { ...base, where, order_by: [{ column: 'amount_yen', desc: true }] }
    const { next_page_token } = await searchLines(counted, EXPENDITURE, 'details', q, ['-', '-'])
    await searchLines(counted, EXPENDITURE, 'details', { ...q, page_token: next_page_token! }, ['-', '-'])
    expect(seen.length).toBe(2)
    expect(Math.max(...seen)).toBeLessThanOrEqual(100)
  })
})
