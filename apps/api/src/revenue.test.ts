import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import type { z } from 'zod'
import type { Db } from './shared/repository/db'
import { authedApp, hexId, insertJurisdiction, insertOrigin, testDb } from './testing'
import { revenueTools as t } from './revenue/usecase'

let db: Db
let sqlite: Database
const app = authedApp()

const request = (path: string, body?: unknown) =>
  app.request(path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, { DB: db })
const okOf = async <S extends z.ZodType>(schema: S, res: Response): Promise<z.output<S>> => {
  const body = await res.json()
  expect(res.status, JSON.stringify(body)).toBe(200)
  return schema.parse(body)
}
const qs = (query: Record<string, string | number | undefined>) => {
  const entries = Object.entries(query).filter(([, v]) => v !== undefined) as [string, string][]
  return entries.length ? `?${new URLSearchParams(entries.map(([k, v]) => [k, String(v)]))}` : ''
}
const listRevenues = async ({ jurisdiction_code = '-', ...query }: Record<string, string | number | undefined>) => okOf(t.list.output, await request(`/v1/jurisdictions/${jurisdiction_code}/revenues${qs(query)}`))
const getRevenue = async (id: string) => okOf(t.get.output, await request(`/v1/revenues/${id}`))
const listSubjects = async (id: string, query: Record<string, string | number | undefined> = {}) => okOf(t.listSubjects.output, await request(`/v1/revenues/${id}/subjects${qs(query)}`))
const getSubject = async (id: string) => okOf(t.getSubject.output, await request(`/v1/revenue-subjects/${id}`))
const listDetails = async (id: string, query: Record<string, string | number | undefined> = {}) => okOf(t.listDetails.output, await request(`/v1/revenue-subjects/${id}/details${qs(query)}`))
const getDetail = async (id: string) => okOf(t.getDetail.output, await request(`/v1/revenue-details/${id}`))
const searchSubjects = async (body: unknown) => okOf(t.searchSubjects.output, await request('/v1/revenue-subjects:search', body))
const searchDetails = async (body: unknown) => okOf(t.searchDetails.output, await request('/v1/revenue-details:search', body))

const insert = (table: string, row: Record<string, unknown>) =>
  sqlite.query(`INSERT INTO ${table} (${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...(Object.values(row) as never[]))

const R = (label: string) => hexId('revenue', label)
const S = (...label: string[]) => hexId('subject', ...label)
const D = (label: string) => hexId('detail', label)
const MISSING = 'f'.repeat(64)

function locate(lineId: string, originId: string, page: number, box?: [number, number, number, number]) {
  const [x0, y0, x1, y1] = box ?? [null, null, null, null]
  insert('revenue_location', {
    line_id: lineId,
    origin_id: originId,
    source_page: page,
    source_x0: x0,
    source_y0: y0,
    source_x1: x1,
    source_y1: y1,
    amount_source_page: page,
    amount_source_x0: x0 === null ? null : x0 + 100,
    amount_source_y0: y0,
    amount_source_x1: x1 === null ? null : x1 + 100,
    amount_source_y1: y1,
  })
}

function subject(row: { id: string; parent: string | null; revenue: string; level: string; code: string | null; name: string; yen: number; origin: string; page: number }) {
  insert('revenue_subject', { subject_id: row.id, node_key: row.id, parent_subject_id: row.parent, revenue_id: row.revenue, level: row.level, code: row.code, name: row.name, amount_yen: row.yen, origin_id: row.origin })
  locate(row.id, row.origin, row.page)
}

function detail(row: { id: string; parent: string | null; subject: string; revenue: string; depth: number; code: string | null; name: string; yen: number | null; page: number }) {
  insert('revenue_detail', {
    detail_id: row.id,
    node_key: row.id,
    parent_detail_id: row.parent,
    subject_id: row.subject,
    revenue_id: row.revenue,
    source_heading: '節',
    node_kind: row.depth === 1 ? '節' : `内訳${row.depth}`,
    depth: row.depth,
    code: row.code,
    name: row.name,
    amount_yen: row.yen,
    origin_id: 'o-settlement',
  })
  locate(row.id, 'o-settlement', row.page)
}

function root(label: string, year: number, kind: string, account: string, total: number, kan: [string, string, number][], jurisdiction = '131091') {
  const id = R(label)
  const origin = kind === 'initial' ? 'o-initial' : 'o-settlement'
  insert('revenue', { revenue_id: id, jurisdiction_code: jurisdiction, fiscal_year: year, document_kind: kind, amendment_number: null, account_name: account, account_kind: account, total_yen: total })
  insert('revenue_origin_link', { link_id: `${label}-o`, revenue_id: id, origin_id: origin })
  for (const [code, name, yen] of kan) {
    subject({ id: S(label, code), parent: null, revenue: id, level: 'kan', code, name, yen, origin, page: Number(code) + 10 })
    subject({ id: S(label, code, '1'), parent: S(label, code), revenue: id, level: 'kou', code: '1', name: `${name}の項`, yen, origin, page: Number(code) + 10 })
  }
  return id
}

const O_INITIAL = { origin_id: 'o-initial', title: '予算書', url: 'https://example.test/initial.pdf', format: 'pdf' as const, sha256: 'a'.repeat(64) }

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertJurisdiction(sqlite, { jurisdiction_code: '131091', name: '品川区' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
  insertOrigin(sqlite, { origin_id: 'o-initial', title: '予算書', url: 'https://example.test/initial.pdf', document_kind: 'initial', sha256: 'a'.repeat(64) })
  insertOrigin(sqlite, { origin_id: 'o-settlement', title: '決算書', url: 'https://example.test/settlement.pdf', sha256: 'b'.repeat(64) })
  for (const [kan_name, category] of [['特別区税', 'local_tax'], ['特別区交付金', 'general_grant'], ['国庫支出金', 'specific_grant']]) insert('fiscal_revenue_category', { kan_name, category })
  root('2026-initial', 2026, 'initial', '一般会計', 600, [['10', '国庫支出金', 300], ['1', '特別区税', 200], ['2', '特別区交付金', 100]])
  root('2026-nh', 2026, 'initial', '国民健康保険事業会計', 50, [['1', '国民健康保険料', 50]])
  root('2025-settlement', 2025, 'settlement', '一般会計', 70, [['1', '特別区税', 70]])
})

describe('歳入（list_revenues・get_revenue）', () => {
  test('自治体コード・年度・資料区分の順に、一般会計を先に、総額と出典つきで返す', async () => {
    const { revenues } = await listRevenues({ jurisdiction_code: '131091' })
    expect(revenues.map((r) => [r.revenue_id, r.fiscal_year, r.document_kind, r.account_name])).toEqual([
      [R('2025-settlement'), 2025, 'settlement', '一般会計'],
      [R('2026-initial'), 2026, 'initial', '一般会計'],
      [R('2026-nh'), 2026, 'initial', '国民健康保険事業会計'],
    ])
    expect(revenues[1]).toEqual({ revenue_id: R('2026-initial'), jurisdiction_code: '131091', fiscal_year: 2026, document_kind: 'initial', account_name: '一般会計', account_kind: '一般会計', total_yen: 600, origins: [O_INITIAL] })
  })

  test('年度・資料区分・会計の名前で絞る。収録の無い自治体は空', async () => {
    const { revenues } = await listRevenues({ jurisdiction_code: '131091', document_kind: 'settlement', account_name: '一般会計' })
    expect(revenues.map((r) => r.revenue_id)).toEqual([R('2025-settlement')])
    expect((await listRevenues({ jurisdiction_code: '131091', fiscal_year: 2026 })).revenues.map((r) => r.revenue_id)).toEqual([R('2026-initial'), R('2026-nh')])
    expect((await listRevenues({ jurisdiction_code: '132039' })).revenues).toEqual([])
  })

  test('自治体を - にすると全自治体を返し、page_size と page_token で頁を送る。条件を変えた page_token は 400、無い自治体は 404', async () => {
    root('other', 2025, 'initial', '一般会計', 1, [], '132039')
    const first = await listRevenues({ page_size: 2 })
    expect(first.revenues.map((r) => r.revenue_id)).toEqual([R('2025-settlement'), R('2026-initial')])
    expect(first.next_page_token).toBeString()
    const second = await listRevenues({ page_size: 2, page_token: first.next_page_token! })
    expect(second.revenues.map((r) => r.revenue_id)).toEqual([R('2026-nh'), R('other')])
    expect(second.next_page_token).toBeNull()
    expect((await request(`/v1/jurisdictions/-/revenues${qs({ page_size: 2, page_token: first.next_page_token!, fiscal_year: 2026 })}`)).status).toBe(400)
    expect((await request('/v1/jurisdictions/999999/revenues')).status).toBe(404)
  })

  test('ID で1つ返す。無い ID は 404、64桁の16進数でない ID は 400', async () => {
    expect(await getRevenue(R('2026-initial'))).toEqual((await listRevenues({ jurisdiction_code: '131091', fiscal_year: 2026 })).revenues[0]!)
    expect((await request(`/v1/revenues/${MISSING}`)).status).toBe(404)
    expect((await request('/v1/revenues/r-2026-initial')).status).toBe(400)
  })
})

describe('歳入の科目（list_revenue_subjects・get_revenue_subject）', () => {
  test('款を印字の番号の順に返し、款の和が総額。印字の頁と冊を返す', async () => {
    const revenue = await getRevenue(R('2026-initial'))
    const { subjects } = await listSubjects(revenue.revenue_id, { level: 'kan' })
    expect(subjects.map((s) => [s.code, s.location.name.page, s.location.amount.page, s.origin_id])).toEqual([
      ['1', 11, 11, 'o-initial'],
      ['2', 12, 12, 'o-initial'],
      ['10', 20, 20, 'o-initial'],
    ])
    expect(subjects.reduce((s, k) => s + k.amount_yen, 0)).toBe(revenue.total_yen)
    expect(subjects.every((s) => s.parent_subject_id === null && s.revenue_id === revenue.revenue_id)).toBe(true)
  })

  test('区分は款の名前で辞書を引き、辞書に無い款は null。項・目も所属する款の区分を持つ', async () => {
    const general = await listSubjects(R('2026-initial'), { level: 'kan' })
    expect(general.subjects.map((s) => [s.name, s.category])).toEqual([
      ['特別区税', 'local_tax'],
      ['特別区交付金', 'general_grant'],
      ['国庫支出金', 'specific_grant'],
    ])
    expect((await listSubjects(R('2026-initial'), { parent_subject_id: S('2026-initial', '1') })).subjects.map((s) => [s.level, s.name, s.category])).toEqual([['kou', '特別区税の項', 'local_tax']])
    expect((await listSubjects(R('2026-nh'), { level: 'kan' })).subjects.map((s) => s.category)).toEqual([null])
  })

  test('辞書にある款の名前でも、特別会計と都道府県の款は区分が null（list_revenue_subjects・search_revenue_subjects とも）', async () => {
    const special = root('2026-special', 2026, 'initial', '特別会計', 40, [['1', '特別区税', 40]])
    const pref = R('pref')
    insert('revenue', { revenue_id: pref, jurisdiction_code: '130001', fiscal_year: 2026, document_kind: 'initial', amendment_number: null, account_name: '一般会計', account_kind: '一般会計', total_yen: 10 })
    subject({ id: S('pref', '1'), parent: null, revenue: pref, level: 'kan', code: '1', name: '特別区税', yen: 10, origin: 'o-initial', page: 1 })
    expect((await listSubjects(special, { level: 'kan' })).subjects.map((s) => s.category)).toEqual([null])
    expect((await listSubjects(pref, { level: 'kan' })).subjects.map((s) => s.category)).toEqual([null])
    const res = await searchSubjects({ document_kind: 'initial', fiscal_year: { min: 2026, max: 2026 }, where: { level: { eq: ['kan'] }, kan_name: { eq: ['特別区税'] } }, page_size: 100 })
    expect(res.subjects.map((s) => [s.revenue_id, s.category]).sort()).toEqual(
      [
        [R('2026-initial'), 'local_tax'],
        [special, null],
        [pref, null],
      ].sort()
    )
  })

  test('科目の頁を page_token で送り、条件を変えた page_token は 400。無い歳入は 404', async () => {
    const id = R('2026-initial')
    const first = await listSubjects(id, { page_size: 4 })
    expect(first.subjects.map((s) => [s.level, s.name])).toEqual([
      ['kan', '特別区税'],
      ['kou', '特別区税の項'],
      ['kan', '特別区交付金'],
      ['kou', '特別区交付金の項'],
    ])
    const second = await listSubjects(id, { page_size: 4, page_token: first.next_page_token! })
    expect(second.subjects.map((s) => s.name)).toEqual(['国庫支出金', '国庫支出金の項'])
    expect(second.next_page_token).toBeNull()
    expect((await request(`/v1/revenues/${id}/subjects${qs({ page_size: 4, page_token: first.next_page_token!, level: 'kan' })}`)).status).toBe(400)
    expect((await request(`/v1/revenues/${MISSING}/subjects`)).status).toBe(404)
    expect((await request('/v1/revenues/r-2026-initial/subjects')).status).toBe(400)
  })
})

describe('歳入の科目・内訳の深い段（get_revenue_subject・list_revenue_details・get_revenue_detail・search）', () => {
  const REV = () => R('2025-settlement')
  const KAN = S('2025', 'kan')
  const KOU = S('2025', 'kou')
  const MOKU = S('2025', 'moku')
  const D1 = D('1')
  const D2 = D('2')
  const D3 = D('3')
  beforeEach(() => {
    subject({ id: KAN, parent: null, revenue: REV(), level: 'kan', code: '2', name: '特別区交付金', yen: 30, origin: 'o-settlement', page: 39 })
    subject({ id: KOU, parent: KAN, revenue: REV(), level: 'kou', code: '1', name: '特別区財政調整交付金', yen: 30, origin: 'o-settlement', page: 39 })
    insert('revenue_subject', { subject_id: MOKU, node_key: MOKU, parent_subject_id: KOU, revenue_id: REV(), level: 'moku', code: '1', name: '普通交付金', amount_yen: 30, origin_id: 'o-settlement' })
    locate(MOKU, 'o-settlement', 40, [10, 20, 110, 30])
    detail({ id: D2, parent: null, subject: MOKU, revenue: REV(), depth: 1, code: '10', name: '特別交付金', yen: 10, page: 41 })
    detail({ id: D1, parent: null, subject: MOKU, revenue: REV(), depth: 1, code: '2', name: '普通交付金', yen: 20, page: 41 })
    detail({ id: D3, parent: D1, subject: MOKU, revenue: REV(), depth: 2, code: null, name: '現年度分', yen: 20, page: 42 })
  })

  test('目を、所属する款・項・区分・印字の頁と枠つきで返す。無い ID は 404、形の違う ID は 400', async () => {
    expect(await getSubject(MOKU)).toEqual({
      level: 'moku',
      subject_id: MOKU,
      node_key: MOKU,
      revenue_id: REV(),
      jurisdiction_code: '131091',
      fiscal_year: 2025,
      document_kind: 'settlement',
      account_name: '一般会計',
      account_kind: '一般会計',
      code: '1',
      name: '普通交付金',
      origin_id: 'o-settlement',
      location: { format: 'pdf', name: { page: 40, box: { x0: 10, y0: 20, x1: 110, y1: 30 } }, amount: { page: 40, box: { x0: 110, y0: 20, x1: 210, y1: 30 } } },
      amount_yen: 30,
      is_leaf: true,
      parent_subject_id: KOU,
      kan: { code: '2', name: '特別区交付金' },
      kou: { code: '1', name: '特別区財政調整交付金' },
      category: 'general_grant',
    })
    const kou = await getSubject(KOU)
    expect([kou.level, kou.is_leaf, kou.parent_subject_id, kou.level === 'kou' && kou.kan]).toEqual(['kou', false, KAN, { code: '2', name: '特別区交付金' }])
    expect((await listSubjects(REV(), { parent_subject_id: KOU })).subjects.map((s) => s.subject_id)).toEqual([MOKU])
    expect((await request(`/v1/revenue-subjects/${MISSING}`)).status).toBe(404)
    expect((await request(`/v1/revenue-subjects/${MOKU.toUpperCase()}`)).status).toBe(400)
  })

  test('目の内訳を深さ・印字の番号の順に頁で返し、depth = 1 の和が目の額。条件を変えた page_token は 400', async () => {
    const moku = await getSubject(MOKU)
    const top = await listDetails(MOKU, { depth: 1 })
    expect(top.details.map((d) => [d.detail_id, d.code, d.amount_yen, d.parent_detail_id, d.is_leaf])).toEqual([
      [D1, '2', 20, null, false],
      [D2, '10', 10, null, true],
    ])
    expect(top.details.reduce((s, d) => s + (d.amount_yen ?? 0), 0)).toBe(moku.amount_yen)
    const first = await listDetails(MOKU, { page_size: 2 })
    expect(first.details.map((d) => d.detail_id)).toEqual([D1, D2])
    const second = await listDetails(MOKU, { page_size: 2, page_token: first.next_page_token! })
    expect(second.details.map((d) => d.detail_id)).toEqual([D3])
    expect(second.next_page_token).toBeNull()
    expect((await request(`/v1/revenue-subjects/${MOKU}/details${qs({ page_size: 2, page_token: first.next_page_token!, depth: 1 })}`)).status).toBe(400)
    expect((await listDetails(MOKU, { parent_detail_id: D1 })).details.map((d) => d.name)).toEqual(['現年度分'])
    expect((await request(`/v1/revenue-subjects/${MISSING}/details`)).status).toBe(404)
  })

  test('内訳を、所属する科目の経路・親・印字の頁つきで返す。無い ID は 404、形の違う ID は 400', async () => {
    const d3 = await getDetail(D3)
    expect([d3.depth, d3.parent_detail_id, d3.subject_id, d3.revenue_id, d3.kan, d3.kou, d3.moku, d3.amount_yen, d3.is_leaf, d3.location.name.page, d3.origin_id]).toEqual([
      2,
      D1,
      MOKU,
      REV(),
      { code: '2', name: '特別区交付金' },
      { code: '1', name: '特別区財政調整交付金' },
      { code: '1', name: '普通交付金' },
      20,
      true,
      42,
      'o-settlement',
    ])
    expect((await request(`/v1/revenue-details/${MISSING}`)).status).toBe(404)
    expect((await request('/v1/revenue-details/d1')).status).toBe(400)
  })

  test('search_revenue_subjects は項・目を、根の値・所属する款・項・区分・子の有無つきで返し、出典を添える', async () => {
    const res = await searchSubjects({ document_kind: 'settlement', fiscal_year: { min: 2025, max: 2025 }, where: { kan_name: { eq: ['特別区交付金'] } }, order_by: [{ column: 'code' }] })
    expect(res.subjects.map((s) => [s.level, s.name, s.level === 'kan' ? null : s.kan.name, s.level === 'moku' ? s.kou?.name : null, s.category, s.is_leaf, s.jurisdiction_code])).toEqual([
      ['kou', '特別区財政調整交付金', '特別区交付金', null, 'general_grant', false, '131091'],
      ['moku', '普通交付金', '特別区交付金', '特別区財政調整交付金', 'general_grant', true, '131091'],
      ['kan', '特別区交付金', null, null, 'general_grant', false, '131091'],
    ])
    expect(res.origins.map((o) => o.origin_id)).toEqual(['o-settlement'])
  })

  test('search_revenue_subjects の is_leaf の行の和が総額。収録の無い年度は空', async () => {
    const res = await searchSubjects({ document_kind: 'settlement', fiscal_year: { min: 2025, max: 2025 }, where: { is_leaf: { eq: true } }, page_size: 100 })
    expect(res.subjects.reduce((s, r) => s + r.amount_yen, 0)).toBe(70 + 30)
    expect((await searchSubjects({ document_kind: 'initial', fiscal_year: { min: 2020, max: 2020 } })).subjects).toEqual([])
  })

  test('search_revenue_details は目の下の節を、根の値・所属する款・項・目つきで返す。depth = 1 の和が目の額', async () => {
    const res = await searchDetails({ document_kind: 'settlement', fiscal_year: { min: 2025, max: 2025 }, where: { subject_id: { eq: [MOKU] }, depth: { eq: [1] } }, order_by: [{ column: 'amount_yen', desc: true }] })
    expect(res.details.map((d) => [d.name, d.amount_yen, d.kan.name, d.kou?.name, d.moku?.name, d.is_leaf, d.jurisdiction_code])).toEqual([
      ['普通交付金', 20, '特別区交付金', '特別区財政調整交付金', '普通交付金', false, '131091'],
      ['特別交付金', 10, '特別区交付金', '特別区財政調整交付金', '普通交付金', true, '131091'],
    ])
    expect(res.details.reduce((s, d) => s + (d.amount_yen ?? 0), 0)).toBe(30)
    expect(res.origins.map((o) => o.origin_id)).toEqual(['o-settlement'])
  })
})
