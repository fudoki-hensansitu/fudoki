import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/server/validators/cf-worker'
import { authedApp } from './testing'
import type { Db } from './shared/repository/db'
import { insertCoverage, insertJurisdiction, insertOrigin, insertSubject, testDb } from './testing'

let db: Db
let sqlite: Database
const app = authedApp()

const get = (path: string) => app.request(path, {}, { DB: db })
const list = async (query = '') => {
  const res = await get(`/v1/jurisdictions${query}`)
  expect(res.status, query).toBe(200)
  return res.json()
}
const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
const rpcBody = async (res: Response) => {
  const text = await res.text()
  const data = /^data: (.*)$/m.exec(text)
  return JSON.parse(data ? data[1]! : text)
}
const rpc = async (method: string, params: unknown = {}) =>
  rpcBody(await app.request('/mcp', { method: 'POST', headers: MCP_HEADERS, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, { DB: db }))

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertJurisdiction(sqlite, { jurisdiction_code: '131016', name: '千代田区' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市', official_url: 'https://www.city.musashino.lg.jp/' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132063', name: '府中市' })
  insertJurisdiction(sqlite, { jurisdiction_code: '342076', name: '府中市', prefecture_name: '広島県' })
  insertOrigin(sqlite, { origin_id: 'o1', title: '令和6年度決算書', url: 'https://example.test/o1.pdf', sha256: 'a' })
  insertOrigin(sqlite, { origin_id: 'o2', title: '令和6年度決算書（特別会計）', url: 'https://example.test/o2.pdf', sha256: 'b' })
  insertOrigin(sqlite, { origin_id: 'o3', title: '令和6年度予算', url: 'https://example.test/o3.csv', document_kind: 'initial', format: 'csv', sha256: 'c' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '国民健康保険事業会計', account_kind: '国民健康保険', origin_id: 'o2' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'initial', account_name: '一般会計', origin_id: 'o3' })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o2' })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
})

describe('自治体（GET /v1/jurisdictions・list_jurisdictions）', () => {
  test('自治体の表の列だけを返し、収録の範囲は持たない', async () => {
    const body = await list(`?name=${encodeURIComponent('武蔵野市')}`)
    expect(body).toEqual({
      jurisdictions: [
        {
          jurisdiction_code: '132039',
          name: '武蔵野市',
          prefecture_code: '13',
          prefecture_name: '東京都',
          ocd_id: 'ocd-division/country:jp/prefecture:13/city:132039',
          official_url: 'https://www.city.musashino.lg.jp/',
        },
      ],
      next_page_token: null,
    })
    const res = await get('/v1/jurisdictions/132039')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual(body.jurisdictions[0])
    expect((await get('/v1/jurisdictions/999999')).status).toBe(404)
    expect((await get('/v1/jurisdictions/13203')).status).toBe(400)
  })

  test('5桁と6桁のコードで同じ結果になる', async () => {
    const six = await list('?code=132039')
    expect(six.jurisdictions).toHaveLength(1)
    expect(await list('?code=13203')).toEqual(six)
  })

  test('絞らなければ全自治体をコード順に、ページをまたいで欠落・重複なく返す', async () => {
    const all = await list()
    expect(all.jurisdictions.map((j: { jurisdiction_code: string }) => j.jurisdiction_code)).toEqual(['131016', '132039', '132063', '342076'])
    const seen: string[] = []
    let token: string | null = null
    for (let i = 0; i < 10; i++) {
      const page: { jurisdictions: { jurisdiction_code: string }[]; next_page_token: string | null } = await list(`?page_size=1${token ? `&page_token=${token}` : ''}`)
      seen.push(...page.jurisdictions.map((j) => j.jurisdiction_code))
      token = page.next_page_token
      if (token === null) break
    }
    expect(seen).toEqual(['131016', '132039', '132063', '342076'])
  })

  test('都道府県のコードで、その都道府県の自治体だけを返す', async () => {
    const codes = async (q: string) => (await list(q)).jurisdictions.map((j: { jurisdiction_code: string }) => j.jurisdiction_code)
    expect(await codes('?prefecture_code=13')).toEqual(['131016', '132039', '132063'])
    expect(await codes('?prefecture_code=34')).toEqual(['342076'])
    expect(await codes('?prefecture_code=01')).toEqual([])
  })

  test('名前で絞ると、名前がその語で始まる自治体を先に並べる', async () => {
    const codes = async (q: string) => (await list(q)).jurisdictions.map((j: { jurisdiction_code: string }) => j.jurisdiction_code)
    insertJurisdiction(sqlite, { jurisdiction_code: '131130', name: '新府中町' })
    expect(await codes(`?name=${encodeURIComponent('府中')}`)).toEqual(['132063', '342076', '131130'])
    // 都道府県名の頭に合えば、その都道府県の自治体も返す（名前がその語で始まる自治体が先）
    expect(await codes(`?name=${encodeURIComponent('広島')}`)).toEqual(['342076'])
    expect(await codes(`?name=${encodeURIComponent('東京')}`)).toEqual(['131016', '131130', '132039', '132063'])
    // 並びを変えても、頁をまたいで欠落・重複しない
    const first = await list(`?name=${encodeURIComponent('府中')}&page_size=2`)
    const rest = await list(`?name=${encodeURIComponent('府中')}&page_size=2&page_token=${first.next_page_token}`)
    expect([...first.jurisdictions, ...rest.jurisdictions].map((j: { jurisdiction_code: string }) => j.jurisdiction_code)).toEqual(['132063', '342076', '131130'])
    expect(rest.next_page_token).toBeNull()
  })

  test('page_token は同じ条件の問い合わせにだけ使える', async () => {
    const first = await list('?page_size=1')
    const res = await get(`/v1/jurisdictions?page_size=1&name=${encodeURIComponent('府中')}&page_token=${first.next_page_token}`)
    expect(res.status).toBe(400)
  })

  test('入力の誤りは 400', async () => {
    for (const q of ['?code=1320', '?code=1320391', '?code=13203a', '?page_size=0', '?page_size=101', '?prefecture_code=1', '?prefecture_code=1a', '?document_kind=draft', `?name=${'a'.repeat(51)}`, '?extra=1'])
      expect((await get(`/v1/jurisdictions${q}`)).status, q).toBe(400)
  })

  test('MCP の tool でも同じ結果を返し、structuredContent が outputSchema に通る', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; outputSchema: unknown; description: string }[]
    const tool = tools.find((t) => t.name === 'list_jurisdictions')!
    expect(tool.description).toContain('list_expenditures')
    const validate = new CfWorkerJsonSchemaValidator().getValidator(tool.outputSchema as never)
    for (const args of [{ name: '武蔵野市' }, { code: '13203' }, {}, { page_size: 1 }]) {
      const body = await rpc('tools/call', { name: 'list_jurisdictions', arguments: args })
      expect(body.result.isError, JSON.stringify(args)).toBeUndefined()
      const result = validate(body.result.structuredContent)
      expect(result.valid, result.valid ? '' : result.errorMessage).toBe(true)
      expect(body.result.structuredContent).toEqual(JSON.parse(body.result.content[0].text))
    }
    const rest = await list(`?name=${encodeURIComponent('武蔵野市')}`)
    expect((await rpc('tools/call', { name: 'list_jurisdictions', arguments: { name: '武蔵野市' } })).result.structuredContent).toEqual(rest)
    const err = await rpc('tools/call', { name: 'list_jurisdictions', arguments: { code: '1' } })
    expect(err.error !== undefined || err.result.isError === true).toBe(true)
  })

})

describe('歳出の資料（GET /v1/expenditures・list_expenditures）', () => {
  const expenditures = async (query = '') => {
    const res = await get(`/v1/expenditures${query}`)
    expect(res.status, query).toBe(200)
    return res.json()
  }
  const keys = (body: { expenditures: { jurisdiction_code: string; fiscal_year: number; document_kind: string; account_name: string }[] }) =>
    body.expenditures.map((e) => [e.jurisdiction_code, e.fiscal_year, e.document_kind, e.account_name].join(' '))

  test('資料×会計を自治体・年度・資料区分の順に返し、同じ資料は一般会計を先にする', async () => {
    const body = await expenditures()
    expect(keys(body)).toEqual(['132039 2024 initial 一般会計', '132039 2024 settlement 一般会計', '132039 2024 settlement 国民健康保険事業会計', '132063 2024 settlement 一般会計'])
    expect(body.uncovered_sources.map((s: { url: string }) => s.url)).toEqual([
      'https://www.soumu.go.jp/iken/zaisei/card.html',
      'https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755',
    ])
  })

  test('自治体・年度・資料区分・会計で絞る。収録の無い自治体は空', async () => {
    expect(keys(await expenditures('?jurisdiction_code=132039&document_kind=settlement'))).toEqual(['132039 2024 settlement 一般会計', '132039 2024 settlement 国民健康保険事業会計'])
    expect(keys(await expenditures(`?account_name=${encodeURIComponent('一般会計')}&fiscal_year=2024&document_kind=settlement`))).toEqual(['132039 2024 settlement 一般会計', '132063 2024 settlement 一般会計'])
    expect((await expenditures('?jurisdiction_code=131016')).expenditures).toEqual([])
  })

  test('ページをまたいで欠落・重複なく返し、page_token は同じ条件にだけ使える', async () => {
    const all = keys(await expenditures())
    const seen: string[] = []
    let token: string | null = null
    for (let i = 0; i < 10; i++) {
      const page = await expenditures(`?page_size=1${token ? `&page_token=${token}` : ''}`)
      seen.push(...keys(page))
      token = page.next_page_token
      if (token === null) break
    }
    expect(seen).toEqual(all)
    const first = await expenditures('?page_size=1')
    expect((await get(`/v1/expenditures?page_size=1&document_kind=initial&page_token=${first.next_page_token}`)).status).toBe(400)
  })

  test('入力の誤りは 400', async () => {
    for (const q of ['?jurisdiction_code=13203', '?fiscal_year=20xx', '?document_kind=draft', '?page_size=0', '?page_size=1001', '?extra=1'])
      expect((await get(`/v1/expenditures${q}`)).status, q).toBe(400)
  })

  test('MCP の tool でも同じ結果を返し、structuredContent が outputSchema に通る', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; outputSchema: unknown }[]
    const validate = new CfWorkerJsonSchemaValidator().getValidator(tools.find((t) => t.name === 'list_expenditures')!.outputSchema as never)
    const body = await rpc('tools/call', { name: 'list_expenditures', arguments: { jurisdiction_code: '132039' } })
    const result = validate(body.result.structuredContent)
    expect(result.valid, result.valid ? '' : result.errorMessage).toBe(true)
    expect(body.result.structuredContent).toEqual(await expenditures('?jurisdiction_code=132039'))
  })

  test('返った条件でそのまま明細を検索できる', async () => {
    insertSubject(sqlite, { document_kind: 'settlement', subject_id: 'a'.repeat(64), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '国民健康保険事業会計', level: '款', origin_id: 'o2' })
    const e = (await expenditures(`?jurisdiction_code=132039&document_kind=settlement&account_name=${encodeURIComponent('国民健康保険事業会計')}`)).expenditures[0]
    const res = await app.request(
      '/v1/expenditures/subjects:search',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          document_kind: e.document_kind,
          fiscal_year: { min: e.fiscal_year, max: e.fiscal_year },
          where: { jurisdiction_code: { eq: [e.jurisdiction_code] }, account_name: { eq: [e.account_name] } },
        }),
      },
      { DB: db }
    )
    expect((await res.json()).subjects).toHaveLength(1)
  })
})

describe('事業評価の年度（GET /v1/evaluations・list_evaluations）', () => {
  test('自治体で絞り、自治体コード・年度の順に返す', async () => {
    sqlite.exec(`INSERT INTO evaluation (evaluation_id, jurisdiction_code, fiscal_year) VALUES ('e2', '132039', 2025), ('e1', '132039', 2024), ('e3', '132063', 2024)`)
    const res = await get('/v1/evaluations?jurisdiction_code=132039')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      evaluations: [
        { evaluation_id: 'e1', jurisdiction_code: '132039', fiscal_year: 2024 },
        { evaluation_id: 'e2', jurisdiction_code: '132039', fiscal_year: 2025 },
      ],
      next_page_token: null,
    })
    expect((await (await get('/v1/evaluations')).json()).evaluations.map((e: { evaluation_id: string }) => e.evaluation_id)).toEqual(['e1', 'e2', 'e3'])
    expect((await get('/v1/evaluations?jurisdiction_code=1320')).status).toBe(400)
  })
})
