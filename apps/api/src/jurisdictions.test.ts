import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/server/validators/cf-worker'
import type { Db } from './shared/repository/db'
import { authedApp, charId, insertCoverage, insertJurisdiction, insertOrigin, insertSubject, testDb, uuidOf } from './testing'

let db: Db
let sqlite: Database
const app = authedApp()

const get = (path: string) => app.request(path, {}, { DB: db })
const list = async (query = '') => {
  const res = await get(`/v1/jurisdictions${query}`)
  expect(res.status, query).toBe(200)
  return res.json()
}
const last = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const codesOf = (body: { jurisdictions: { name: string }[] }) => body.jurisdictions.map((j) => last(j.name))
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
  insertJurisdiction(sqlite, { jurisdiction_code: '131016', name: '千代田区', slug: 'chiyoda' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市', slug: 'musashino', official_url: 'https://www.city.musashino.lg.jp/' })
  insertJurisdiction(sqlite, { jurisdiction_code: '132063', name: '府中市', slug: 'fuchu' })
  insertJurisdiction(sqlite, { jurisdiction_code: '342076', name: '府中市', slug: 'fuchu', prefecture_name: '広島県', prefecture_slug: 'hiroshima' })
  insertOrigin(sqlite, { origin_id: 'o1', title: '令和6年度決算書', url: 'https://example.test/o1.pdf', sha256: 'a'.repeat(64) })
  insertOrigin(sqlite, { origin_id: 'o2', title: '令和6年度決算書（特別会計）', url: 'https://example.test/o2.pdf', sha256: 'b'.repeat(64) })
  insertOrigin(sqlite, { origin_id: 'o3', title: '令和6年度予算', url: 'https://example.test/o3.csv', document_kind: 'initial', format: 'csv', sha256: 'c'.repeat(64) })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '国民健康保険事業会計', account_kind: '国民健康保険', origin_id: 'o2' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
  insertCoverage(sqlite, { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'initial', account_name: '一般会計', origin_id: 'o3' })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o2' })
  insertCoverage(sqlite, { jurisdiction_code: '132063', fiscal_year: 2024, document_kind: 'settlement', account_name: '一般会計', origin_id: 'o1' })
})

describe('自治体（GET /v1/jurisdictions・list_jurisdictions）', () => {
  test('自治体の表の列だけを返し、収録の範囲は持たない', async () => {
    const body = await list(`?display_name=${encodeURIComponent('武蔵野市')}`)
    expect(body).toEqual({
      jurisdictions: [
        {
          name: 'jurisdictions/132039',
          display_name: '武蔵野市',
          slug: 'musashino',
          prefecture_code: '13',
          prefecture_name: '東京都',
          prefecture_slug: 'tokyo',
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
    expect(codesOf(all)).toEqual(['131016', '132039', '132063', '342076'])
    const seen: string[] = []
    let token: string | null = null
    for (let i = 0; i < 10; i++) {
      const page: { jurisdictions: { name: string }[]; next_page_token: string | null } = await list(`?page_size=1${token ? `&page_token=${token}` : ''}`)
      seen.push(...codesOf(page))
      token = page.next_page_token
      if (token === null) break
    }
    expect(seen).toEqual(['131016', '132039', '132063', '342076'])
  })

  test('slug で絞ると、同じ slug の自治体を全部返し、prefecture_slug で見分けられる', async () => {
    const body: { jurisdictions: { name: string; prefecture_slug: string }[] } = await list('?slug=fuchu')
    expect(body.jurisdictions.map((j) => [last(j.name), j.prefecture_slug])).toEqual([['132063', 'tokyo'], ['342076', 'hiroshima']])
    expect(codesOf(await list('?slug=fuch'))).toEqual([])
  })

  test('都道府県のコードで、その都道府県の自治体だけを返す', async () => {
    const codes = async (q: string) => codesOf(await list(q))
    expect(await codes('?prefecture_code=13')).toEqual(['131016', '132039', '132063'])
    expect(await codes('?prefecture_code=34')).toEqual(['342076'])
    expect(await codes('?prefecture_code=01')).toEqual([])
  })

  test('名前で絞ると、名前がその語で始まる自治体を先に並べる', async () => {
    const codes = async (q: string) => codesOf(await list(q))
    insertJurisdiction(sqlite, { jurisdiction_code: '131130', name: '新府中町' })
    expect(await codes(`?display_name=${encodeURIComponent('府中')}`)).toEqual(['132063', '342076', '131130'])
    expect(await codes(`?display_name=${encodeURIComponent('広島')}`)).toEqual(['342076'])
    expect(await codes(`?display_name=${encodeURIComponent('東京')}`)).toEqual(['131016', '131130', '132039', '132063'])
    const first = await list(`?display_name=${encodeURIComponent('府中')}&page_size=2`)
    const rest = await list(`?display_name=${encodeURIComponent('府中')}&page_size=2&page_token=${first.next_page_token}`)
    expect(codesOf({ jurisdictions: [...first.jurisdictions, ...rest.jurisdictions] })).toEqual(['132063', '342076', '131130'])
    expect(rest.next_page_token).toBeNull()
  })

  test('page_token は同じ条件の問い合わせにだけ使える', async () => {
    const first = await list('?page_size=1')
    const res = await get(`/v1/jurisdictions?page_size=1&display_name=${encodeURIComponent('府中')}&page_token=${first.next_page_token}`)
    expect(res.status).toBe(400)
  })

  test('入力の誤りは 400', async () => {
    for (const q of ['?code=1320', '?code=1320391', '?code=13203a', '?page_size=0', '?prefecture_code=1', '?prefecture_code=1a', '?slug=Fuchu', '?document_kind=draft', `?display_name=${'a'.repeat(51)}`, '?name=1', '?extra=1'])
      expect((await get(`/v1/jurisdictions${q}`)).status, q).toBe(400)
  })

  test('MCP の tool でも同じ結果を返し、structuredContent が outputSchema に通る', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; outputSchema: unknown; description: string }[]
    const tool = tools.find((t) => t.name === 'list_jurisdictions')!
    expect(tool.description).toContain('list_expenditures')
    const validate = new CfWorkerJsonSchemaValidator().getValidator(tool.outputSchema as never)
    for (const args of [{ display_name: '武蔵野市' }, { code: '13203' }, {}, { page_size: 1 }]) {
      const body = await rpc('tools/call', { name: 'list_jurisdictions', arguments: args })
      expect(body.result.isError, JSON.stringify(args)).toBeUndefined()
      const result = validate(body.result.structuredContent)
      expect(result.valid, result.valid ? '' : result.errorMessage).toBe(true)
      expect(body.result.structuredContent).toEqual(JSON.parse(body.result.content[0].text))
    }
    const rest = await list(`?display_name=${encodeURIComponent('武蔵野市')}`)
    expect((await rpc('tools/call', { name: 'list_jurisdictions', arguments: { display_name: '武蔵野市' } })).result.structuredContent).toEqual(rest)
    expect((await rpc('tools/call', { name: 'get_jurisdiction', arguments: { name: 'jurisdictions/132039' } })).result.structuredContent).toEqual(rest.jurisdictions[0])
    const err = await rpc('tools/call', { name: 'list_jurisdictions', arguments: { code: '1' } })
    expect(err.error !== undefined || err.result.isError === true).toBe(true)
  })

})

describe('歳出の資料（GET /v1/jurisdictions/{jurisdiction_code}/expenditures・list_expenditures）', () => {
  const expenditures = async (query = '', code = '-') => {
    const res = await get(`/v1/jurisdictions/${code}/expenditures${query}`)
    expect(res.status, query).toBe(200)
    return res.json()
  }
  const keys = (body: { expenditures: { name: string; fiscal_year: number; document_kind: string; account_name: string }[] }) =>
    body.expenditures.map((e) => [e.name.split('/')[1], e.fiscal_year, e.document_kind, e.account_name].join(' '))

  test('資料×会計を自治体・年度・資料区分の順に返し、同じ資料は一般会計を先にする', async () => {
    const body = await expenditures()
    expect(keys(body)).toEqual(['132039 2024 initial 一般会計', '132039 2024 settlement 一般会計', '132039 2024 settlement 国民健康保険事業会計', '132063 2024 settlement 一般会計'])
  })

  test('自治体・年度・資料区分・会計で絞る。収録の無い自治体は空、無い自治体は 404', async () => {
    expect(keys(await expenditures('?document_kind=settlement', '132039'))).toEqual(['132039 2024 settlement 一般会計', '132039 2024 settlement 国民健康保険事業会計'])
    expect(keys(await expenditures(`?account_name=${encodeURIComponent('一般会計')}&fiscal_year=2024&document_kind=settlement`))).toEqual(['132039 2024 settlement 一般会計', '132063 2024 settlement 一般会計'])
    expect((await expenditures('', '131016')).expenditures).toEqual([])
    expect((await get('/v1/jurisdictions/999999/expenditures')).status).toBe(404)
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
    expect((await get(`/v1/jurisdictions/-/expenditures?page_size=1&document_kind=initial&page_token=${first.next_page_token}`)).status).toBe(400)
    expect((await get(`/v1/jurisdictions/132039/expenditures?page_size=1&page_token=${first.next_page_token}`)).status).toBe(400)
  })

  test('入力の誤りは 400', async () => {
    for (const q of ['?jurisdiction_code=132039', '?fiscal_year=20xx', '?document_kind=draft', '?page_size=0', '?extra=1'])
      expect((await get(`/v1/jurisdictions/-/expenditures${q}`)).status, q).toBe(400)
    expect((await get('/v1/jurisdictions/13203/expenditures')).status).toBe(400)
  })

  test('MCP の tool でも同じ結果を返し、structuredContent が outputSchema に通る', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; outputSchema: unknown }[]
    const validate = new CfWorkerJsonSchemaValidator().getValidator(tools.find((t) => t.name === 'list_expenditures')!.outputSchema as never)
    const body = await rpc('tools/call', { name: 'list_expenditures', arguments: { parent: 'jurisdictions/132039' } })
    const result = validate(body.result.structuredContent)
    expect(result.valid, result.valid ? '' : result.errorMessage).toBe(true)
    expect(body.result.structuredContent).toEqual(await expenditures('', '132039'))
  })

  test('返った name の下でそのまま明細を検索できる', async () => {
    insertSubject(sqlite, { document_kind: 'settlement', subject_id: charId('a'), jurisdiction_code: '132039', fiscal_year: 2024, account_name: '国民健康保険事業会計', level: 'kan', origin_id: 'o2' })
    const e = (await expenditures(`?document_kind=settlement&account_name=${encodeURIComponent('国民健康保険事業会計')}`, '132039')).expenditures[0]
    const res = await app.request(
      `/v1/${e.name}/subjects:search`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ document_kind: e.document_kind, fiscal_year: { min: e.fiscal_year, max: e.fiscal_year } }),
      },
      { DB: db }
    )
    const subjects = (await res.json()).subjects
    expect(subjects.map((s: { name: string }) => s.name)).toEqual([`${e.name}/subjects/${charId('a')}`])
  })
})

describe('事業評価の年度（GET /v1/jurisdictions/{jurisdiction_code}/evaluations・list_evaluations）', () => {
  test('自治体の下に、自治体コード・年度の順に返す。- はすべての自治体、無い自治体は 404', async () => {
    const [e1, e2, e3] = ['e1', 'e2', 'e3'].map(uuidOf)
    sqlite.exec(`INSERT INTO evaluation (evaluation_id, jurisdiction_code, fiscal_year) VALUES ('${e2}', '132039', 2025), ('${e1}', '132039', 2024), ('${e3}', '132063', 2024)`)
    const res = await get('/v1/jurisdictions/132039/evaluations')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      evaluations: [
        { name: `jurisdictions/132039/evaluations/${e1}`, fiscal_year: 2024, origins: [] },
        { name: `jurisdictions/132039/evaluations/${e2}`, fiscal_year: 2025, origins: [] },
      ],
      next_page_token: null,
    })
    expect((await (await get('/v1/jurisdictions/-/evaluations')).json()).evaluations.map((e: { name: string }) => last(e.name))).toEqual([e1, e2, e3])
    expect((await get('/v1/jurisdictions/1320/evaluations')).status).toBe(400)
    expect((await get('/v1/jurisdictions/999999/evaluations')).status).toBe(404)
  })
})
