import { beforeEach, describe, expect, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { CfWorkerJsonSchemaValidator } from '@modelcontextprotocol/server/validators/cf-worker'
import { tools as operations } from './app'
import type { Db } from './shared/repository/db'
import { SYNCED_TABLES } from './shared/repository/columns'
import { authedApp, insertDetail, insertOrigin, insertSubject, testAssemblyDb, testDb, uuidOf } from './testing'

let db: Db
let sqlite: Database
const app = authedApp()

const id = (prefix: string) => uuidOf(prefix)
const [K1, M1, M2, S1, OLD, K1I] = [id('a1'), id('b1'), id('b2'), id('c1'), id('d1'), id('a2')]
const [E, EI, E19] = [id('e0'), id('e1'), id('e2')]

const rpcBody = async (res: Response) => {
  const text = await res.text()
  const data = /^data: (.*)$/m.exec(text)
  return JSON.parse(data ? data[1]! : text)
}

const get = (path: string) => app.request(path, {}, { DB: db })
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  app.request(
    path,
    { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: typeof body === 'string' ? body : JSON.stringify(body) },
    { DB: db }
  )
const J = '132039'
const SEARCH = '/v1/jurisdictions/-/expenditures/-/subjects:search'
const DETAIL_SEARCH = '/v1/jurisdictions/-/expenditures/-/details:search'
const ROOT_OF: Record<string, string> = { [K1]: E, [M1]: E, [M2]: E, [S1]: E, [K1I]: EI, [OLD]: E19 }
const ROOT = (expenditureId: string) => `jurisdictions/${J}/expenditures/${expenditureId}`
const SUBJECT_NAME = (subjectId: string, expenditureId = ROOT_OF[subjectId] ?? E) => `${ROOT(expenditureId)}/subjects/${subjectId}`
const DETAIL_NAME = (detailId: string, expenditureId = ROOT_OF[detailId] ?? E) => `${ROOT(expenditureId)}/details/${detailId}`
const EXPENDITURE = (expenditureId: string) => `/v1/${ROOT(expenditureId)}`
const SUBJECTS = (expenditureId: string) => `/v1/${ROOT(expenditureId)}/subjects`
const SUBJECT = (subjectId: string, expenditureId?: string) => `/v1/${SUBJECT_NAME(subjectId, expenditureId)}`
const DETAILS = (expenditureId: string) => `/v1/${ROOT(expenditureId)}/details`
const DETAIL = (detailId: string, expenditureId?: string) => `/v1/${DETAIL_NAME(detailId, expenditureId)}`
const search = (body: Record<string, unknown>) => post(SEARCH, { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, ...body })
const last = (name: string) => name.slice(name.lastIndexOf('/') + 1)
const ids = (body: { subjects: { name: string }[] }) => body.subjects.map((n) => last(n.name))
const originIds = (body: { origins: { origin_id: string }[] }) => body.origins.map((o) => o.origin_id)

const insertRoot = (s: Database, row: { expenditure_id: string; fiscal_year: number; document_kind: string; total_yen: number; origins: string[] }) => {
  s.query('INSERT INTO expenditure (expenditure_id, jurisdiction_code, fiscal_year, document_kind, account_name, account_kind, total_yen) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    row.expenditure_id,
    '132039',
    row.fiscal_year,
    row.document_kind,
    '一般会計',
    '一般会計',
    row.total_yen
  )
  for (const origin_id of row.origins)
    s.query('INSERT INTO expenditure_origin_link (link_id, expenditure_id, origin_id) VALUES (?, ?, ?)').run(`${row.expenditure_id}:${origin_id}`, row.expenditure_id, origin_id)
}

beforeEach(() => {
  ;({ db, sqlite } = testDb())
  insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/o1', sha256: 'a'.repeat(64) })
  insertOrigin(sqlite, { origin_id: 'o2', title: '決算書2', url: 'https://example.test/o2', sha256: 'b'.repeat(64) })
  insertRoot(sqlite, { expenditure_id: E, fiscal_year: 2024, document_kind: 'settlement', total_yen: 900, origins: ['o1', 'o2'] })
  insertRoot(sqlite, { expenditure_id: EI, fiscal_year: 2024, document_kind: 'initial', total_yen: 950, origins: ['o1'] })
  insertRoot(sqlite, { expenditure_id: E19, fiscal_year: 2019, document_kind: 'settlement', total_yen: 1, origins: [] })
  insertSubject(sqlite, { expenditure_id: E, subject_id: K1, level: 'kan', name: '総務費', amount_yen: 900, origin_id: 'o1' })
  insertSubject(sqlite, { expenditure_id: E, subject_id: M1, parent_subject_id: K1, level: 'moku', name: '庁舎管理費', amount_yen: 500, cofog_status: 'assigned', cofog_code: '01.3', origin_id: 'o1' })
  insertSubject(sqlite, { expenditure_id: E, subject_id: M2, parent_subject_id: K1, level: 'moku', name: '広報費', amount_yen: 400, cofog_status: 'tentative', cofog_code: '01.3', origin_id: 'o1' })
  insertDetail(sqlite, { expenditure_id: E, detail_id: S1, subject_id: M1, breakdown: 'setsu', source_heading: '節', node_kind: '節', name: '委託料', amount_yen: 500, origin_id: 'o2' })
  insertSubject(sqlite, { expenditure_id: EI, subject_id: K1I, node_key: K1, level: 'kan', name: '総務費', amount_yen: 950, origin_id: 'o1' })
  insertSubject(sqlite, { expenditure_id: E19, subject_id: OLD, level: 'moku', name: '古い', amount_yen: 1, cofog_status: 'out_of_scope', origin_id: 'o1' })
})

describe('kill switch', () => {
  test('serving が on 以外なら全パスで 503 と no-store', async () => {
    sqlite.query(`UPDATE control SET value = 'off' WHERE key = 'serving'`).run()
    for (const path of ['/', '/openapi.json', '/v1/jurisdictions']) {
      const res = await get(path)
      expect(res.status).toBe(503)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      expect((await res.json()).error.status).toBe('UNAVAILABLE')
    }
    expect((await search({})).status).toBe(503)
  })

  test('control が読めないときも止める', async () => {
    sqlite.query('DROP TABLE control').run()
    expect((await get('/')).status).toBe(503)
  })
})

describe('crawler の除外', () => {
  test('robots.txt は全拒否で、すべての応答に noindex, nofollow', async () => {
    const robots = await get('/robots.txt')
    expect(robots.status).toBe(200)
    expect(await robots.text()).toBe('User-agent: *\nDisallow: /\n')
    for (const path of ['/robots.txt', '/health', '/openapi.json', '/no-such-path']) {
      expect((await get(path)).headers.get('X-Robots-Tag')).toBe('noindex, nofollow')
    }
  })
})

describe('ブラウザからの読み取り（CORS）', () => {
  test('/v1/ の下も /mcp も CORS の header を返さない', async () => {
    const pre = await app.request(SEARCH, { method: 'OPTIONS', headers: { Origin: 'https://example.test', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' } }, { DB: db })
    expect(pre.headers.get('Access-Control-Allow-Origin')).toBeNull()
    const res = await app.request('/v1/jurisdictions', { headers: { Origin: 'https://example.test' } }, { DB: db })
    expect(res.status).toBe(200)
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull()
    expect((await get('/mcp')).headers.get('Access-Control-Allow-Origin')).toBeNull()
  })
})

describe('GET /health', () => {
  test('200 と {status: ok}、no-store', async () => {
    const res = await get('/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(res.headers.get('Cache-Control')).toBe('no-store')
  })

  test('D1 を一切読まない（binding が壊れていても 200）', async () => {
    const touched: string[] = []
    const broken = { prepare: (sql: string) => (touched.push(sql), Promise.reject(new Error('boom'))), batch: () => Promise.reject(new Error('boom')) }
    const res = await app.request('/health', {}, { DB: broken })
    expect(res.status).toBe(200)
    expect(touched).toEqual([])
    expect((await app.request('/health', {}, {})).status).toBe(200)
  })

  test('kill switch が off でも 200', async () => {
    sqlite.query(`UPDATE control SET value = 'off' WHERE key = 'serving'`).run()
    expect((await get('/health')).status).toBe(200)
    expect((await get('/')).status).toBe(503)
  })

})

describe('search', () => {
  test('絞り込み・boolean の復元・origins は一度ずつ', async () => {
    const res = await search({ where: { level: { eq: ['moku'] } }, order_by: [{ column: 'amount_yen', desc: true }] })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(ids(body)).toEqual([M1, M2])
    expect(body.subjects[0].is_leaf).toBe(true)
    expect(body.subjects[0].parent_subject).toBe(SUBJECT_NAME(K1))
    expect(body.subjects[0]).not.toHaveProperty('cofog')
    expect(body.subjects[0].name).toBe(SUBJECT_NAME(M1))
    expect(body.next_page_token).toBeNull()
    expect(originIds(body)).toEqual(['o1'])
  })

  test('document_kind で行を絞り、決算と当初予算は node_key で対応する', async () => {
    const body = await (await post(SEARCH, { document_kind: 'initial', fiscal_year: { min: 2024, max: 2024 } })).json()
    expect(ids(body)).toEqual([K1I])
    for (const key of ['document_kind', 'jurisdiction_code', 'expenditure_id', 'subject_id', 'fiscal_year', 'account_name', 'account_kind', 'amount_phase']) expect(body.subjects[0]).not.toHaveProperty(key)
    expect(body.subjects[0].name).toBe(SUBJECT_NAME(K1I))
    expect(body.subjects[0].node_key).toBe(K1)
    expect(body.subjects[0].amount_yen).toBe(950)
  })

  test('内訳の検索は breakdown で絞れる', async () => {
    const res = await post(DETAIL_SEARCH, { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, where: { breakdown: { eq: ['setsu'] } } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.details.map((d: { name: string }) => d.name)).toEqual([DETAIL_NAME(S1)])
    expect(body.details[0].subject).toBe(SUBJECT_NAME(M1))
    expect(body.details[0].breakdown).toEqual({ kind: 'setsu', setsu: null })
    expect(originIds(body)).toEqual(['o2'])
  })

  test('節の名称で、番号の変わる前と後の年度をまとめて絞れる', async () => {
    insertDetail(sqlite, { fiscal_year: 2019, detail_id: id('f3'), subject_id: M1, breakdown: 'setsu', name: '委託料', expenditure_setsu_id: 'setsu-13-2019', origin_id: 'o1' })
    insertDetail(sqlite, { fiscal_year: 2020, detail_id: id('f4'), subject_id: M1, breakdown: 'setsu', name: '委託料', expenditure_setsu_id: 'setsu-12', origin_id: 'o1' })
    insertDetail(sqlite, { fiscal_year: 2020, detail_id: id('f5'), subject_id: M1, breakdown: 'setsu', name: '旅費', expenditure_setsu_id: 'setsu-08', origin_id: 'o1' })
    const search = (setsu: string) => post(DETAIL_SEARCH, { document_kind: 'settlement', fiscal_year: { min: 2019, max: 2020 }, where: { setsu: { eq: [setsu] } } })
    const body = await (await search('委託料')).json()
    expect(body.details.map((d: { breakdown: unknown }) => d.breakdown)).toEqual([{ kind: 'setsu', setsu: '委託料' }, { kind: 'setsu', setsu: '委託料' }])
    expect((await search('委託')).status).toBe(400)
  })

  test('path の自治体・歳出で検索を絞り、- はまたぐ。MCP は parent で同じ', async () => {
    const under = (parent: string, body: Record<string, unknown> = {}) => post(`/v1/${parent}/subjects:search`, { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, ...body })
    expect(ids(await (await under(ROOT(E))).json())).toEqual([K1, M1, M2])
    expect(ids(await (await under(`jurisdictions/${J}/expenditures/-`)).json())).toEqual([K1, M1, M2])
    expect(ids(await (await under(ROOT(E19))).json())).toEqual([])
    expect(ids(await (await under('jurisdictions/131016/expenditures/-')).json())).toEqual([])
    expect((await under('jurisdictions/1310/expenditures/-')).status).toBe(400)
    expect((await under(ROOT(E), { parent: ROOT(E19) })).status).toBe(400)
    const op = operations.find((o) => o.name === 'search_expenditure_subjects')!
    const mcp = (await op.run({ db, assembly: testAssemblyDb().db }, op.input.parse({ document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, parent: `jurisdictions/131016/expenditures/-` }) as never)) as { subjects: unknown[] }
    expect(mcp.subjects).toEqual([])
  })

  test('列挙の列に知らない値を渡すと 0 件ではなく 400 で正しいコードを返す', async () => {
    const res = await search({ where: { level: { eq: ['目'] } } })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.error.status).toBe('INVALID_ARGUMENT')
    expect(body.error.message).toContain('"kan"|"kou"|"moku"')
    const details = await post(DETAIL_SEARCH, { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, where: { breakdown: { eq: ['事業'] } } })
    expect(details.status).toBe(400)
    expect((await details.json()).error.message).toContain('"project"|"setsu"|"other"')
  })

  test('GLOB の特殊文字は escape される', async () => {
    insertSubject(sqlite, { expenditure_id: E, subject_id: id('f1'), name: 'a*b[c]?', cofog_status: 'unclassifiable', origin_id: 'o1' })
    insertSubject(sqlite, { expenditure_id: E, subject_id: id('f2'), name: 'axb', cofog_status: 'unclassifiable', origin_id: 'o1' })
    const body = await (await search({ where: { display_name: { prefix: 'a*b' } } })).json()
    expect(ids(body)).toEqual([id('f1')])
    expect(ids(await (await search({ where: { display_name: { contains: '[c]?' } } })).json())).toEqual([id('f1')])
  })

  test('ページングは order_by の末尾に subject_id を足して順序を決める', async () => {
    const base = { order_by: [{ column: 'level' }], page_size: 2 }
    const page1 = await (await search(base)).json()
    expect(page1.subjects).toHaveLength(2)
    expect(page1.next_page_token).toBeString()
    const page2 = await (await search({ ...base, page_token: page1.next_page_token })).json()
    expect(page2.next_page_token).toBeNull()
    expect([...ids(page1), ...ids(page2)]).toEqual([K1, M1, M2])
  })

  test('page_token は page_size を変えても使え、別の問い合わせでは 400', async () => {
    const page1 = await (await search({ page_size: 1 })).json()
    expect((await search({ page_size: 3, page_token: page1.next_page_token })).status).toBe(200)
    const other = await search({ page_size: 1, where: { amount_yen: { min: 1 } }, page_token: page1.next_page_token })
    expect(other.status).toBe(400)
    expect((await other.json()).error.message).toContain('別の問い合わせ')
    expect((await search({ page_token: '!!' })).status).toBe(400)
    expect((await search({ page_token: 'a'.repeat(513) })).status).toBe(400)
  })

  test.each([
    ['body が空のオブジェクト', {}],
    ['document_kind なし', { fiscal_year: { min: 2024, max: 2024 } }],
    ['fiscal_year なし', { document_kind: 'settlement' }],
    ['補正予算', { document_kind: 'supplementary', fiscal_year: { min: 2024, max: 2024 } }],
    ['4年', { fiscal_year: { min: 2021, max: 2024 } }],
    ['max < min', { fiscal_year: { min: 2024, max: 2023 } }],
    ['年が範囲外', { fiscal_year: { min: 0, max: 1 } }],
    ['巨大な年', { fiscal_year: { min: 1e20, max: 1e20 } }],
    ['小数の年', { fiscal_year: { min: 2024.5, max: 2025 } }],
    ['未知のキー', { foo: 1 }],
    ['where の未知の列', { where: { row_hash: { eq: ['x'] } } }],
    ['where の fiscal_year', { where: { fiscal_year: { min: 1 } } }],
    ['where の document_kind', { where: { document_kind: { eq: ['initial'] } } }],
    ['条件のキーが空', { where: { display_name: {} } }],
    ['条件の未知のキー', { where: { display_name: { like: 'x' } } }],
    ['型違いの条件', { where: { amount_yen: { prefix: 'x' } } }],
    ['eq が空', { where: { display_name: { eq: [] } } }],
    ['eq が 101 個', { where: { display_name: { eq: Array.from({ length: 101 }, (_, i) => String(i)) } } }],
    ['文字列が 201 文字', { where: { display_name: { prefix: 'a'.repeat(201) } } }],
    ['bind が多すぎる', { where: { display_name: { eq: Array.from({ length: 50 }, (_, i) => `a${i}`) }, code: { eq: Array.from({ length: 41 }, (_, i) => `b${i}`) } } }],
    ['order_by が許可列でない', { order_by: [{ column: 'row_hash' }] }],
    ['order_by が 6 個', { order_by: Array.from({ length: 6 }, () => ({ column: 'display_name' })) }],
    ['order_by が同じ列', { order_by: [{ column: 'display_name' }, { column: 'display_name', desc: true }] }],
    ['parent の形が違う', { parent: 'jurisdictions/132039' }],
    ['parent の自治体が - でも数字でもない', { parent: 'jurisdictions/x/expenditures/-' }],
    ['page_size が 0', { page_size: 0 }],
    ['page_size が小数', { page_size: 1.5 }],
    ['filter 文字列は受けない', { filter: 'document_kind = "settlement"' }],
  ])('%s は 400 と INVALID_ARGUMENT', async (_, body) => {
    const exact = ['body が空のオブジェクト', 'document_kind なし', 'fiscal_year なし', '補正予算', '6年', 'max < min', '年が範囲外', '巨大な年', '小数の年'].includes(_)
    const r = await post(SEARCH, exact ? body : { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, ...body })
    expect(r.status).toBe(400)
    const json = await r.json()
    expect(json.error.status).toBe('INVALID_ARGUMENT')
    expect(json.error.message).toBeString()
  })

  test('上限を超えた page_size は 400 にせず上限に丸める', async () => {
    const r = await search({ page_size: 100_000 })
    expect(r.status).toBe(200)
    expect((await r.json()).subjects.length).toBeLessThanOrEqual(1000)
  })

  test('MCP に POST 以外で来たら 405 と UNIMPLEMENTED', async () => {
    const r = await get('/mcp')
    expect(r.status).toBe(405)
    expect((await r.json()).error).toMatchObject({ code: 405, status: 'UNIMPLEMENTED', details: [{ reason: 'METHOD_NOT_ALLOWED' }] })
  })

  test('誤りの応答は理由と、誤りのある入力の場所をすべて返す', async () => {
    const json = await (await search({ where: { level: { eq: ['目'] } }, page_size: 0 })).json()
    const [info, badRequest] = json.error.details
    expect(info).toEqual({ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'INVALID_INPUT', domain: 'api.fudoki.dev', metadata: {} })
    expect(badRequest['@type']).toBe('type.googleapis.com/google.rpc.BadRequest')
    expect(badRequest.fieldViolations.map((v: { field: string }) => v.field).sort()).toEqual(['page_size', 'where.level.eq.0'])
  })

  test('bind がちょうど上限なら通る', async () => {
    const eq = Array.from({ length: 88 }, (_, i) => `n${i}`)
    expect((await search({ where: { display_name: { eq } } })).status).toBe(200)
    expect((await search({ where: { display_name: { eq: [...eq, 'x'] } } })).status).toBe(400)
  })

  test('JSON でない body・大きすぎる body', async () => {
    const bad = await post(SEARCH, '{not json')
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.status).toBe('INVALID_ARGUMENT')
    const big = await post(SEARCH, JSON.stringify({ x: 'a'.repeat(20000) }))
    expect(big.status).toBe(413)
  })

  test('SQL インジェクションの値は bind される', async () => {
    const body = await (await search({ where: { display_name: { eq: [`x' OR 1=1 --`], prefix: `"; DROP TABLE control; --` } } })).json()
    expect(body.subjects).toEqual([])
    expect(sqlite.query('SELECT count(*) AS n FROM control').get()).toEqual({ n: 1 })
  })

})

describe('get と list', () => {
  test('get_expenditure は歳出だけを返し、科目を含まない', async () => {
    const res = await get(EXPENDITURE(E))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.name).toBe(ROOT(E))
    expect(body.document_kind).toBe('settlement')
    expect(body.total_yen).toBe(900)
    expect(originIds(body)).toEqual(['o1', 'o2'])
    expect(Object.keys(body).sort()).toEqual(['account_kind', 'account_name', 'document_kind', 'fiscal_year', 'name', 'origins', 'total_yen'])
  })

  test('list_expenditures は資料区分と年度で絞る', async () => {
    const body = await (await get('/v1/jurisdictions/-/expenditures?fiscal_year=2024&document_kind=initial')).json()
    expect(body.expenditures.map((e: { name: string }) => e.name)).toEqual([ROOT(EI)])
    expect(body.next_page_token).toBeNull()
  })

  test('get_expenditure_subject は科目だけを返し、子の科目も内訳も含まない', async () => {
    const res = await get(SUBJECT(K1))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.name).toBe(SUBJECT_NAME(K1))
    expect(body.level).toBe('kan')
    expect(body.parent_subject).toBeNull()
    expect(body.origin_id).toBe('o1')
    expect(body.is_leaf).toBe(false)
    for (const key of ['child_subjects', 'details', 'origins', 'locations', 'line', 'amount_phase', 'cofog', 'kan']) expect(body).not.toHaveProperty(key)
  })

  test('目は親の科目の ID を持ち、款・項の印字は写さない', async () => {
    const body = await (await get(SUBJECT(M1))).json()
    expect(body.level).toBe('moku')
    expect(body.parent_subject).toBe(SUBJECT_NAME(K1))
    for (const key of ['kan', 'kou', 'jurisdiction_code', 'expenditure_id', 'parent_subject_id', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', 'cofog']) expect(body).not.toHaveProperty(key)
  })

  test('子の科目は親の下の list で、level と parent_subject で絞る', async () => {
    const children = await (await get(`${SUBJECTS(E)}?parent_subject=${encodeURIComponent(SUBJECT_NAME(K1))}`)).json()
    expect(ids(children)).toEqual([M1, M2])
    expect(children.next_page_token).toBeNull()
    expect(ids(await (await get(`${SUBJECTS(E)}?level=kan`)).json())).toEqual([K1])
    expect(ids(await (await get(SUBJECTS(EI))).json())).toEqual([K1I])
    const paged = await (await get(`${SUBJECTS(E)}?level=moku&page_size=1`)).json()
    expect(ids(paged)).toEqual([M1])
    expect(ids(await (await get(`${SUBJECTS(E)}?level=moku&page_size=1&page_token=${paged.next_page_token}`)).json())).toEqual([M2])
    expect((await get(`${SUBJECTS(E)}?level=kan&page_size=1&page_token=${paged.next_page_token}`)).status).toBe(400)
  })

  test('内訳は歳出の下の list で返し、subject で科目の下に絞る。款で絞ると目の内訳を含めない', async () => {
    const under = (subjectId: string, query = '') => get(`${DETAILS(E)}?subject=${encodeURIComponent(SUBJECT_NAME(subjectId))}${query}`)
    const body = await (await under(M1)).json()
    expect(body.details.map((d: { name: string; breakdown: { kind: string } }) => [d.breakdown.kind, d.name])).toEqual([['setsu', DETAIL_NAME(S1)]])
    expect(body.next_page_token).toBeNull()
    expect((await (await get(DETAILS(E))).json()).details.map((d: { name: string }) => d.name)).toEqual([DETAIL_NAME(S1)])
    expect((await (await under(K1)).json()).details).toEqual([])
    expect((await (await under(M1, '&breakdown=project')).json()).details).toEqual([])
    expect((await (await under(M1, '&depth=2')).json()).details).toEqual([])
    const elsewhere = await get(`${DETAILS(EI)}?subject=${encodeURIComponent(SUBJECT_NAME(M1))}`)
    expect(elsewhere.status).toBe(400)
    expect((await elsewhere.json()).error.details[1].fieldViolations[0].field).toBe('subject')
  })

  test('get_expenditure_detail は内訳だけを返し、科目は subject の name で指す', async () => {
    const res = await get(DETAIL(S1))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.name).toBe(DETAIL_NAME(S1))
    expect(body.subject).toBe(SUBJECT_NAME(M1))
    expect(body.depth).toBe(1)
    expect(body.parent_detail).toBeNull()
    expect(body.is_subject_remainder).toBe(false)
    expect(body.origin_id).toBe('o2')
    for (const key of ['child_subjects', 'details', 'origins', 'locations', 'line', 'expenditure_id', 'detail_id', 'subject_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', 'kan', 'kou', 'moku']) expect(body).not.toHaveProperty(key)
  })

  test('印字の位置は format で分け、PDF は名前・金額の頁と枠、CSV は行番号を返す', async () => {
    sqlite.query('DELETE FROM expenditure_location WHERE line_id = ?').run(S1)
    sqlite
      .query('INSERT INTO expenditure_location (line_id, origin_id, kind, source_page, source_x0, source_y0, source_x1, source_y1, amount_source_page, amount_source_y0, amount_source_y1) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(S1, 'o2', 'pdf', 3, 10, 20, 30, 40, 4, 50, 60)
    expect((await (await get(DETAIL(S1))).json()).location).toEqual({
      format: 'pdf',
      name: { page: 3, box: { x0: 10, y0: 20, x1: 30, y1: 40 } },
      amount: { page: 4, box: { x0: null, y0: 50, x1: null, y1: 60 } },
    })
    sqlite.query("UPDATE expenditure_location SET kind = 'csv', source_page = NULL, amount_source_page = NULL, source_line = 7, amount_source_line = 8 WHERE line_id = ?").run(M1)
    expect((await (await get(SUBJECT(M1))).json()).location).toEqual({ format: 'csv', name: { line: 7 }, amount: { line: 8 } })
  })

  test('資料区分ごとに別の ID、無ければ 404、親の違う name も 404、不正な ID は 400', async () => {
    expect((await (await get(SUBJECT(K1I))).json()).amount_yen).toBe(950)
    const wrongJurisdiction = `/v1/jurisdictions/131016/expenditures/${E}`
    for (const path of [EXPENDITURE(id('ff')), SUBJECTS(id('ff')), SUBJECT(id('ff')), DETAILS(id('ff')), DETAIL(id('ff')), SUBJECT(K1, EI), DETAIL(S1, EI), wrongJurisdiction, `${wrongJurisdiction}/subjects/${K1}`]) {
      const missing = await get(path)
      expect(missing.status, path).toBe(404)
      expect((await missing.json()).error.status).toBe('NOT_FOUND')
    }
    for (const bad of ['k1', K1.toUpperCase(), `${K1}0`]) {
      for (const path of [EXPENDITURE(bad), SUBJECTS(bad), SUBJECT(bad), DETAILS(bad), DETAIL(bad)]) {
        const res = await get(path)
        expect(res.status, path).toBe(400)
        expect((await res.json()).error.status).toBe('INVALID_ARGUMENT')
      }
    }
    expect((await get(`/v1/jurisdictions/13203/expenditures/${E}`)).status).toBe(400)
    expect((await get(`${SUBJECTS(E)}?parent_subject=k1`)).status).toBe(400)
    expect((await get(`${DETAILS(E)}?parent_detail=k1`)).status).toBe(400)
  })
})

const TOOL_NAMES = [
  'count_evaluation_sheets',
  'get_assembly_meeting',
  'get_assembly_member',
  'get_evaluation',
  'get_evaluation_sheet',
  'get_evaluation_sheet_text',
  'get_expenditure',
  'get_expenditure_detail',
  'get_expenditure_subject',
  'get_jurisdiction',
  'get_project',
  'get_revenue',
  'get_revenue_detail',
  'get_revenue_subject',
  'list_assembly_meetings',
  'list_assembly_members',
  'list_assembly_speeches',
  'list_evaluation_sheets',
  'list_evaluations',
  'list_expenditure_details',
  'list_expenditure_subjects',
  'list_expenditures',
  'list_jurisdictions',
  'list_project_years',
  'list_projects',
  'list_revenue_details',
  'list_revenue_subjects',
  'list_revenues',
  'search_evaluation_sheets',
  'search_expenditure_details',
  'search_expenditure_subjects',
  'search_project_years',
  'search_revenue_details',
  'search_revenue_subjects',
]

describe('MCP', () => {
  const rpc = async (method: string, params: unknown = {}, id = 1) => {
    const res = await app.request(
      '/mcp',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      },
      { DB: db }
    )
    return { res, body: res.status === 200 ? await rpcBody(res) : null }
  }
  const call = (name: string, args: unknown) => rpc('tools/call', { name, arguments: args })
  const base = { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } }

  test('initialize → tools/list → tools/call', async () => {
    const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '0' } })
    expect(init.body.result.serverInfo.name).toBe('fudoki-api')
    expect(init.body.result.instructions).toContain('read-only search of Japanese municipal expenditure budgets and settlements, project evaluation sheets, projects followed across years and municipal council minutes')
    const list = await rpc('tools/list')
    expect(list.body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(TOOL_NAMES)
    const res = await call('search_expenditure_subjects', { ...base, where: { level: { eq: ['moku'] } }, page_size: 1 })
    const out = JSON.parse(res.body.result.content[0].text)
    expect(out.subjects).toHaveLength(1)
    expect(out.next_page_token).toBeString()
    expect(res.body.result.isError).toBeUndefined()
  })

  test('入力の誤りは tool の結果として返る（isError か JSON-RPC の error）', async () => {
    const bad = await call('search_expenditure_subjects', { document_kind: 'settlement' })
    const failed = bad.body.error !== undefined || bad.body.result.isError === true
    expect(failed).toBe(true)
    for (const [name, args] of [
      ['get_expenditure', { name: ROOT(id('ff')) }],
      ['get_expenditure_subject', { name: SUBJECT_NAME(id('ff')) }],
      ['get_expenditure_detail', { name: DETAIL_NAME(id('ff')) }],
      ['list_expenditure_subjects', { parent: ROOT(id('ff')) }],
      ['list_expenditure_details', { parent: ROOT(id('ff')) }],
    ] as const) {
      const missing = await call(name, args)
      expect(missing.body.result.isError, name).toBe(true)
      const resource = 'name' in args ? args.name : args.parent
      expect(JSON.parse(missing.body.result.content[0].text).error).toMatchObject({ code: 404, status: 'NOT_FOUND', details: [{ reason: 'RESOURCE_NOT_FOUND', metadata: { name: resource } }] })
    }
    const malformed = await call('get_expenditure_subject', { name: 'k1' })
    expect(malformed.body.error !== undefined || malformed.body.result.isError === true).toBe(true)
  })

})

const MCP_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
const mcp = (body: string | unknown, headers: Record<string, string> = MCP_HEADERS) =>
  app.request('/mcp', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) }, { DB: db })
const toolCall = (args: unknown, id = 1) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'search_expenditure_subjects', arguments: args } })
const valid = { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } }

describe('MCP の batch', () => {
  test('最上位が配列の要求は JSON-RPC のエラーで 400（検索は実行されない）', async () => {
    const calls: string[] = []
    const spy: Db = { prepare: (sql) => (calls.push(sql), db.prepare(sql)), batch: (s) => db.batch(s) }
    const res = await app.request('/mcp', { method: 'POST', headers: MCP_HEADERS, body: JSON.stringify([toolCall(valid, 1), toolCall(valid, 2)]) }, { DB: spy })
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.jsonrpc).toBe('2.0')
    expect(body.error.code).toBe(-32600)
    expect(body.id).toBeNull()
    expect(calls.filter((c) => c.includes('expenditure_subject'))).toEqual([])
    expect((await mcp([])).status).toBe(400)
  })

  test('壊れた JSON・巨大な body・JSON でない Content-Type は JSON-RPC のエラー', async () => {
    const bad = await mcp('{nope')
    expect(bad.status).toBe(400)
    expect((await bad.json()).error.code).toBe(-32700)
    expect((await mcp('x'.repeat(20000))).status).toBe(413)
    const ct = await mcp(toolCall(valid), { 'Content-Type': 'text/plain', Accept: 'application/json' })
    expect(ct.status).toBe(415)
  })

  test('想定外の例外の詳細は tool の結果に出さない', async () => {
    sqlite.query('DROP TABLE expenditure_subject').run()
    const orig = console.error
    const logged: unknown[] = []
    console.error = (...a: unknown[]) => void logged.push(a)
    try {
      const res = await mcp(toolCall(valid))
      const text = (await rpcBody(res)).result.content[0].text
      expect(JSON.parse(text).error).toMatchObject({ code: 500, status: 'INTERNAL', message: '内部エラー', details: [{ reason: 'INTERNAL_ERROR', metadata: {} }] })
      expect(text).not.toContain('no such table')
      expect(String(logged[0])).toContain('no such table')
    } finally {
      console.error = orig
    }
  })

  test('REST も想定外の例外の詳細を返さない', async () => {
    sqlite.query('DROP TABLE expenditure_subject').run()
    const orig = console.error
    console.error = () => {}
    try {
      const res = await search({})
      expect(res.status).toBe(500)
      expect(JSON.stringify(await res.json())).not.toContain('no such table')
    } finally {
      console.error = orig
    }
  })

})

describe('REST の入口の検査', () => {
  test('Content-Type が JSON でないと 415、壊れた JSON は 400', async () => {
    const text = await app.request(SEARCH, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(valid) }, { DB: db })
    expect(text.status).toBe(415)
    expect((await text.json()).error).toMatchObject({ code: 415, status: 'INVALID_ARGUMENT', details: [{ reason: 'UNSUPPORTED_MEDIA_TYPE' }] })
    const none = await app.request(SEARCH, { method: 'POST', body: JSON.stringify(valid) }, { DB: db })
    expect(none.status).toBe(415)
    expect((await post(SEARCH, '{"a":')).status).toBe(400)
    expect((await post(SEARCH, '')).status).toBe(400)
  })

  test('body の上限は Content-Length ではなく読んだバイト数で検査する', async () => {
    const big = new TextEncoder().encode(JSON.stringify({ x: 'a'.repeat(20000) }))
    const stream = new ReadableStream({ start(c) { c.enqueue(big.slice(0, 10000)); c.enqueue(big.slice(10000)); c.close() } })
    const res = await app.request(SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': '10' }, body: stream, duplex: 'half' } as never, { DB: db })
    expect(res.status).toBe(413)
    const ok = JSON.stringify({ ...valid, pad: '' })
    expect((await post(SEARCH, ok)).status).toBe(400)
  })

  test('UTF-8 として不正な body は 400', async () => {
    const res = await app.request(SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]) }, { DB: db })
    expect(res.status).toBe(400)
  })

  test.each([
    ['最上位', '{"__proto__":{"a":1},"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024}}'],
    ['where の中', '{"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024},"where":{"display_name":{"__proto__":1}}}'],
    ['配列の中', '{"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024},"where":{"display_name":{"eq":[{"__proto__":1}]}}}'],
  ])('__proto__ は %s でも 400', async (_, body) => {
    const res = await post(SEARCH, body)
    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toContain('__proto__')
    expect((await mcp('{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"__proto__":1}}')).status).toBe(400)
  })

  test('constructor などは今までどおり未知のキーとして 400', async () => {
    expect((await search({ constructor: 1 })).status).toBe(400)
    expect((await search({ where: { constructor: { eq: ['x'] } } })).status).toBe(400)
  })

  test('Get の query は strict', async () => {
    for (const one of [EXPENDITURE(E), SUBJECT(K1), DETAIL(S1)]) expect((await get(`${one}?foo=1`)).status, one).toBe(400)
  })

  test('List の query と path は strict', async () => {
    for (const list of [SUBJECTS(E), DETAILS(E), '/v1/jurisdictions/-/expenditures']) {
      expect((await get(`${list}?foo=1`)).status, list).toBe(400)
      expect((await get(`${list}?page_size=abc`)).status, list).toBe(400)
      expect((await get(`${list}?page_size=0`)).status, list).toBe(400)
      expect((await get(`${list}?page_size=1001`)).status, list).toBe(200)
      expect((await get(`${list}?page_size=2`)).status, list).toBe(200)
      expect((await get(`${list}?page_token=!!`)).status, list).toBe(400)
    }
    expect((await get(`${SUBJECTS(E)}?level=目`)).status).toBe(400)
    expect((await get(`${DETAILS(E)}?breakdown=事業`)).status).toBe(400)
    expect((await get(`${DETAILS(E)}?depth=abc`)).status).toBe(400)
    expect((await get(`${DETAILS(E)}?depth=0`)).status).toBe(400)
    expect((await get(`${DETAILS(E)}?depth=1.5`)).status).toBe(400)
    expect((await get(`/v1/jurisdictions/-/expenditures?fiscal_year=1e20`)).status).toBe(400)
  })

})

describe('応答のヘッダー', () => {
  test('成功・エラー・404・MCP のすべてに Cache-Control: no-store', async () => {
    const responses = [
      await get('/'),
      await get('/openapi.json'),
      await get(SUBJECT(K1)),
      await get(SUBJECT(id('ff'))),
      await get(SUBJECT('k1')),
      await get(EXPENDITURE(E)),
      await get(SUBJECTS(E)),
      await get(DETAILS(E)),
      await get(DETAIL(S1)),
      await get('/nope'),
      await search({}),
      await search({ where: { display_name: {} } }),
      await post(SEARCH, '{bad'),
      await mcp(toolCall(valid)),
      await mcp('{bad'),
      await get('/mcp'),
    ]
    for (const r of responses) expect(r.headers.get('Cache-Control'), String(r.status)).toBe('no-store')
  })
})

describe('入力の文字と位置', () => {
  test('NUL を含む制御文字は文字列入力で 400', async () => {
    for (const bad of ['a\u0000b', 'a\u001fb', 'a\u007fb', '\u0000']) {
      for (const where of [{ display_name: { eq: [bad] } }, { display_name: { not_eq: [bad] } }, { display_name: { prefix: bad } }, { display_name: { suffix: bad } }, { display_name: { contains: bad } }]) {
        const res = await search({ where })
        expect(res.status, JSON.stringify(where)).toBe(400)
      }
    }
    expect((await search({ where: { display_name: { eq: ['タブ\u0009'] } } })).status).toBe(400)
    expect((await search({ where: { display_name: { eq: ['通常 の 文字'] } } })).status).toBe(200)
  })

  test('GLOB のパターンが 50 バイトを超えると 400', async () => {
    const res = await search({ where: { display_name: { prefix: 'a'.repeat(50) } } })
    expect(res.status).toBe(400)
    expect((await res.json()).error.message).toContain('50 バイト')
    expect((await search({ where: { display_name: { prefix: 'a'.repeat(49) } } })).status).toBe(200)
  })

  test('page_token の位置は 100,000 まで', async () => {
    const token = (o: number) => btoa(JSON.stringify({ o, h: 'x' })).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
    const over = await search({ page_token: token(100001) })
    expect(over.status).toBe(400)
    expect((await over.json()).error.message).toContain('100000')
    expect((await (await search({ page_token: token(100000) })).json()).error.message).toContain('別の問い合わせ')
  })

  test('page_token の形式は base64url だけ', async () => {
    expect((await search({ page_token: 'a b' })).status).toBe(400)
    expect((await search({ page_token: 'a=' })).status).toBe(400)
  })
})

describe('行と出典は1つの往復で読む', () => {
  const reads = async (path: string, init: RequestInit = {}) => {
    const prepared: string[] = []
    const batches: number[] = []
    const spy: Db = { prepare: (sql) => (prepared.push(sql), db.prepare(sql)), batch: (s) => (batches.push(s.length), db.batch(s)) }
    await app.request(path, init, { DB: spy })
    return { prepared: prepared.filter((sql) => sql.includes('expenditure')).length, batches }
  }

  test('search は行・印字の位置・出典を1文で読み、get_expenditure は D1 の batch を1回だけ使い、get_expenditure_subject・detail は行と印字の位置を1文で読み、子の一覧は親の有無と頁を1回の batch で読む', async () => {
    expect(await reads(SEARCH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(valid) })).toEqual({ prepared: 1, batches: [] })
    expect(await reads(EXPENDITURE(E))).toEqual({ prepared: 2, batches: [2] })
    expect(await reads(SUBJECT(K1))).toEqual({ prepared: 1, batches: [] })
    expect(await reads(DETAIL(S1))).toEqual({ prepared: 1, batches: [] })
    expect(await reads(SUBJECTS(E))).toEqual({ prepared: 2, batches: [2] })
    expect(await reads(DETAILS(E))).toEqual({ prepared: 2, batches: [2] })
  })
})

describe('JSON の重複キー', () => {
  test('後勝ちで消えた側の __proto__ は検査しない。結果は where を空にした場合と同じ', async () => {
    const dup = '{"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024},"where":{"__proto__":1},"where":{}}'
    const empty = '{"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024},"where":{}}'
    const a = await post(SEARCH, dup)
    expect(a.status).toBe(200)
    expect(await a.json()).toEqual(await (await post(SEARCH, empty)).json())
    expect((await post(SEARCH, '{"document_kind":"settlement","fiscal_year":{"min":2024,"max":2024},"where":{},"where":{"__proto__":1}}')).status).toBe(400)
  })
})

describe('MCP 2026-07-28', () => {
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
  const modern = (method: string, params: Record<string, unknown> = {}, extra: Record<string, string> = {}) =>
    mcp(
      { jsonrpc: '2.0', id: 1, method, params: { ...params, _meta: meta } },
      { ...MCP_HEADERS, 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': method, ...extra }
    )

  test('initialize なしで tools/list と tools/call が通る', async () => {
    const list = await rpcBody(await modern('tools/list'))
    expect(list.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(TOOL_NAMES)
    const res = await modern('tools/call', { name: 'search_expenditure_subjects', arguments: valid }, { 'Mcp-Name': 'search_expenditure_subjects' })
    const body = await rpcBody(res)
    expect(body.result.isError).toBeUndefined()
    expect(JSON.parse(body.result.content[0].text).subjects.length).toBeGreaterThan(0)
  })

  test('Mcp-Method ヘッダが無い要求は検索を実行せずに断る', async () => {
    const calls: string[] = []
    const spy: Db = { prepare: (sql) => (calls.push(sql), db.prepare(sql)), batch: (s) => db.batch(s) }
    const orig = console.error
    console.error = () => {}
    let res: Response
    try {
      res = await app.request(
        '/mcp',
        {
          method: 'POST',
          headers: { ...MCP_HEADERS, 'MCP-Protocol-Version': '2026-07-28' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_expenditure_subjects', arguments: valid, _meta: meta } }),
        },
        { DB: spy }
      )
    } finally {
      console.error = orig
    }
    expect(res.status).toBe(400)
    expect(calls.filter((c) => c.includes('expenditure_subject'))).toEqual([])
  })

  test('subscriptions/listen は長い SSE を開かずに 400 で断る。listChanged は名乗らない', async () => {
    const res = await modern('subscriptions/listen', { notifications: { toolsListChanged: true } })
    expect(res.status).toBe(400)
    expect(res.headers.get('Content-Type')).toContain('application/json')
    expect((await res.json()).error.code).toBe(-32601)
    const discover = await rpcBody(await modern('server/discover'))
    expect(discover.result.capabilities.tools.listChanged).toBe(false)
  })

  test('batch は 2026-07-28 の形でも 400 で、検索は実行されない', async () => {
    const calls: string[] = []
    const spy: Db = { prepare: (sql) => (calls.push(sql), db.prepare(sql)), batch: (s) => db.batch(s) }
    const one = (id: number) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'search_expenditure_subjects', arguments: valid, _meta: meta } })
    const res = await app.request('/mcp', { method: 'POST', headers: { ...MCP_HEADERS, 'MCP-Protocol-Version': '2026-07-28' }, body: JSON.stringify([one(1), one(2)]) }, { DB: spy })
    expect(res.status).toBe(400)
    expect(calls.filter((c) => c.includes('expenditure_subject'))).toEqual([])
  })
})

describe('operation の応答は output の schema に合う', () => {
  const IDS = {
    settlement: { R: id('9a'), P: id('e1'), Q: id('e4'), C: id('e2'), D: id('e3'), D2: id('e5') },
    initial: { R: id('9b'), P: id('f1'), Q: id('f4'), C: id('f2'), D: id('f3'), D2: id('f5') },
  } as const
  const filled = (table: string, row: Record<string, string | number>) => {
    const cols = SYNCED_TABLES[table]!.columns
    const dflt = (type: string) => (type === 'string' ? 'x' : 1)
    return { ...Object.fromEntries(cols.filter((c) => !c.nullable).map((c) => [c.name, dflt(c.type)])), ...row }
  }
  beforeEach(() => {
    insertOrigin(sqlite, filled('fiscal_origin', { origin_id: 'of', fiscal_year: 2023, title: '決算書', url: 'https://example.test/of', format: 'pdf', sha256: 'f'.repeat(64) }))
    for (const document_kind of ['settlement', 'initial'] as const) {
      const { R, P, Q, C, D, D2 } = IDS[document_kind]
      insertRoot(sqlite, { expenditure_id: R, fiscal_year: 2023, document_kind, total_yen: 1, origins: ['of'] })
      const row = (table: string, r: Record<string, string | number>) => filled(table, { expenditure_id: R, origin_id: 'of', code: '1', ...r })
      insertSubject(sqlite, row('expenditure_subject', { subject_id: P, level: 'kan' }))
      insertSubject(sqlite, row('expenditure_subject', { subject_id: Q, parent_subject_id: P, level: 'kou' }))
      insertSubject(sqlite, row('expenditure_subject', { subject_id: C, parent_subject_id: Q, level: 'moku', cofog_status: 'assigned', cofog_code: '01.1' }))
      insertDetail(sqlite, row('expenditure_detail', { detail_id: D, subject_id: C, breakdown: 'project', depth: 1 }))
      insertDetail(sqlite, row('expenditure_detail', { detail_id: D2, parent_detail_id: D, subject_id: C, breakdown: 'setsu', depth: 2 }))
    }
    const csv = Object.values(IDS.initial).slice(1)
    sqlite.query(`UPDATE expenditure_location SET kind = 'csv', source_line = 1, amount_source_line = 2 WHERE line_id IN (${csv.map(() => '?').join(', ')})`).run(...csv)
  })

  const year = { min: 2023, max: 2023 }
  const calls = (document_kind: 'settlement' | 'initial'): [string, Record<string, unknown>][] => {
    const { R, P, Q, C, D, D2 } = IDS[document_kind]
    return [
      ['list_expenditures', { parent: 'jurisdictions/-', fiscal_year: 2023, document_kind }],
      ['get_expenditure', { name: ROOT(R) }],
      ['list_expenditure_subjects', { parent: ROOT(R) }],
      ['list_expenditure_subjects', { parent: ROOT(R), page_size: 1 }],
      ['get_expenditure_subject', { name: SUBJECT_NAME(P, R) }],
      ['get_expenditure_subject', { name: SUBJECT_NAME(Q, R) }],
      ['get_expenditure_subject', { name: SUBJECT_NAME(C, R) }],
      ['list_expenditure_details', { parent: ROOT(R), subject: SUBJECT_NAME(C, R) }],
      ['list_expenditure_details', { parent: ROOT(R), subject: SUBJECT_NAME(P, R) }],
      ['list_expenditure_details', { parent: ROOT(R) }],
      ['get_expenditure_detail', { name: DETAIL_NAME(D, R) }],
      ['get_expenditure_detail', { name: DETAIL_NAME(D2, R) }],
      ['search_expenditure_details', { parent: ROOT(R), document_kind, fiscal_year: year }],
      ['search_expenditure_subjects', { document_kind, fiscal_year: year }],
      ['search_expenditure_subjects', { document_kind, fiscal_year: year, page_size: 1 }],
      ['search_expenditure_subjects', { document_kind, fiscal_year: year, where: { display_name: { eq: ['存在しない'] } } }],
      ['search_expenditure_details', { document_kind, fiscal_year: year }],
    ]
  }

  const run = (name: string, input: unknown) => {
    const op = operations.find((o) => o.name === name)!
    return op.run({ db, assembly: testAssemblyDb().db }, op.input.parse(input) as never)
  }
  const parse = (name: string, out: unknown) => {
    const result = operations.find((o) => o.name === name)!.output.safeParse(out)
    expect(result.success, `${name}: ${result.success ? '' : JSON.stringify(result.error.issues)}`).toBe(true)
  }

  test('歳出の operation（決算・当初予算、PDF・CSV の位置、款・項・目、深さ 1・2 の内訳、空の結果・次ページ）が Zod の output に通る', async () => {
    for (const document_kind of ['settlement', 'initial'] as const) {
      for (const [name, input] of calls(document_kind)) parse(name, await run(name, input))
      const subjects = (await run('search_expenditure_subjects', { document_kind, fiscal_year: year })) as { subjects: { level: string; location: { format: string } }[]; origins: unknown[] }
      expect(subjects.subjects.map((s) => s.level).sort()).toEqual(['kan', 'kou', 'moku'])
      expect(subjects.subjects[0]!.location.format).toBe(document_kind === 'settlement' ? 'pdf' : 'csv')
      expect(subjects.origins).toHaveLength(1)
      const { R, C } = IDS[document_kind]
      const details = (await run('list_expenditure_details', { parent: ROOT(R), subject: SUBJECT_NAME(C, R) })) as { details: { depth: number }[] }
      expect(details.details.map((d) => d.depth)).toEqual([1, 2])
      const paged = (await run('search_expenditure_subjects', { document_kind, fiscal_year: year, page_size: 1 })) as { next_page_token: string | null }
      expect(paged.next_page_token).toBeString()
    }
  })

  test('tools/call の structuredContent が tools/list の outputSchema（JSON Schema）に通る', async () => {
    const list = await rpcBody(await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }))
    const validators = new CfWorkerJsonSchemaValidator()
    const schemaOf = (name: string) => list.result.tools.find((t: { name: string }) => t.name === name).outputSchema
    const call = async (name: string, args: unknown) => {
      const body = await rpcBody(await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }))
      expect(body.result.isError, `${name}: ${body.result.isError ? body.result.content[0].text : ''}`).toBeUndefined()
      return body.result.structuredContent
    }
    for (const document_kind of ['settlement', 'initial'] as const) {
      for (const [name, args] of calls(document_kind)) {
        const result = validators.getValidator(schemaOf(name))(await call(name, args))
        expect(result.valid, `${name} ${JSON.stringify(args)}: ${result.valid ? '' : result.errorMessage}`).toBe(true)
      }
    }
    const wrapped = (name: string) => {
      const validator = validators.getValidator(schemaOf(name))
      return (value: unknown) => validator({ result: value }).valid
    }
    const subject = wrapped('get_expenditure_subject')
    const kan = (await call('get_expenditure_subject', { name: SUBJECT_NAME(IDS.settlement.P, IDS.settlement.R) })).result
    const moku = (await call('get_expenditure_subject', { name: SUBJECT_NAME(IDS.settlement.C, IDS.settlement.R) })).result
    expect(kan.level).toBe('kan')
    expect(subject(kan)).toBe(true)
    expect(subject({ ...kan, extra: 1 })).toBe(false)
    expect(subject({ ...kan, level: '節' })).toBe(false)
    expect(subject({ ...kan, level: 'moku' })).toBe(false)
    expect(subject({ ...kan, parent_subject: SUBJECT_NAME(IDS.settlement.P, IDS.settlement.R) })).toBe(false)
    expect(subject({ ...kan, name: 'jurisdictions/132039/expenditures/x/subjects/y' })).toBe(false)
    expect(subject(moku)).toBe(true)
    expect(subject({ ...moku, cofog: { status: 'assigned', code: '01.1' } })).toBe(false)
    const detail = wrapped('get_expenditure_detail')
    const d1 = (await call('get_expenditure_detail', { name: DETAIL_NAME(IDS.settlement.D, IDS.settlement.R) })).result
    const d2 = (await call('get_expenditure_detail', { name: DETAIL_NAME(IDS.settlement.D2, IDS.settlement.R) })).result
    expect([d1.depth, d2.depth]).toEqual([1, 2])
    expect(detail(d1)).toBe(true)
    expect(detail(d2)).toBe(true)
    expect(detail({ ...d1, extra: 1 })).toBe(false)
    expect(detail({ ...d1, parent_detail: DETAIL_NAME(IDS.settlement.D, IDS.settlement.R) })).toBe(false)
    expect(detail({ ...d2, parent_detail: null })).toBe(false)
    expect(detail({ ...d2, breakdown: { kind: 'project', setsu: null } })).toBe(false)
    expect(detail({ ...d1, location: { format: 'csv', name: { page: 1, box: null }, amount: { line: 1 } } })).toBe(false)
    const expenditure = validators.getValidator(schemaOf('get_expenditure'))
    const root = await call('get_expenditure', { name: ROOT(IDS.settlement.R) })
    expect(expenditure(root).valid).toBe(true)
    expect(expenditure({ ...root, extra: 1 }).valid).toBe(false)
  })
})
