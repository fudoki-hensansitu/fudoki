import { describe, expect, test } from 'bun:test'
import { changePct, formatYen, kanChanges, reiwa, type FlowDepth, type YearTotal } from '../jurisdiction/types'
import { fetchRoute } from './routes.testing'
import { emptyHead, pageHead, type Head } from '../jurisdiction/html'
import { homeEntries } from './jurisdiction-routes'
import type { ApiCall } from './fudoki-api'
import { jurisdictionAt, loadFlow, loadSettlementSummary } from './jurisdiction'
import { financeProps, hubProps, placeOf, projectsProps, resolveJurisdiction, toLatest, toProjects, toYear, townPlace } from '../pages/[prefecture]/_loader'
import { Hono } from 'hono'
import type { Context } from 'hono'
import { searchBody } from './api-schema.testing'
import type { Env } from './env'
import { appYears } from './app-data'

const id = (n: number) => n.toString(16).padStart(64, '0')
type Row = Record<string, unknown> & { node_id: string; fiscal_year: number }
const node = (over: Record<string, unknown>): Row => ({ document_kind: 'settlement', jurisdiction_code: '131148', account_name: '一般会計', axis: '科目', is_subject: true, parent_node_id: null, origin_id: 'o1', source_page: 1, amount_source_page: 2, kan_name: null, kou_name: null, node_id: '', fiscal_year: 0, ...over })
const KAN = [node({ node_id: id(1), node_kind: '款', name: '子ども教育費', amount_yen: 600, fiscal_year: 2025 }), node({ node_id: id(2), node_kind: '款', name: '総務費', amount_yen: 400, fiscal_year: 2025 }), node({ node_id: id(3), node_kind: '款', name: '子ども教育費', amount_yen: 500, fiscal_year: 2024 })]
const MOKU_2025 = [
  node({ node_id: id(10), node_kind: '目', name: '積立金', amount_yen: 900, fiscal_year: 2025, kan_name: '諸支出金', kou_name: '積立金' }),
  node({ node_id: id(11), parent_node_id: id(20), node_kind: '目', name: '保育園費', amount_yen: 300, fiscal_year: 2025, kan_name: '子ども教育費', kou_name: '子ども費' }),
]
const MOKU_2024 = [node({ node_id: id(12), node_kind: '目', name: '保育園費', amount_yen: 200, fiscal_year: 2024, kan_name: '子ども教育費', kou_name: '子ども費' })]
const CHILDREN: Record<string, Record<string, Row[]>> = {
  [id(1)]: { 科目: [node({ node_id: id(20), parent_node_id: id(1), node_kind: '項', name: '子ども費', amount_yen: 600, fiscal_year: 2025 })] },
  [id(2)]: { 科目: [node({ node_id: id(21), parent_node_id: id(2), node_kind: '項', name: '総務管理費', amount_yen: 400, fiscal_year: 2025 })] },
  [id(20)]: { 科目: [node({ node_id: id(11), parent_node_id: id(20), node_kind: '目', name: '保育園費', amount_yen: 300, fiscal_year: 2025 })] },
  [id(11)]: { 節: [node({ node_id: id(30), parent_node_id: id(11), axis: '節', is_subject: false, node_kind: '節', name: '扶助費', amount_yen: 250, fiscal_year: 2025 }), node({ node_id: id(31), parent_node_id: id(11), axis: '節', is_subject: false, node_kind: '節', name: '委託料', amount_yen: 50, fiscal_year: 2025 })] },
}

const expenditureId = (code: unknown, fy: unknown, kind: unknown) => `${code}${fy}${kind === 'settlement' ? 1 : 0}`.padStart(64, '0')
const expenditureOf = (r: Record<string, unknown>) => `jurisdictions/${r.jurisdiction_code}/expenditures/${expenditureId(r.jurisdiction_code, r.fiscal_year, r.document_kind)}`
const toSubject = ({ node_id, parent_node_id, node_kind, axis: _, is_subject: __, ...rest }: Row) => ({ ...rest, expenditure_id: expenditureId(rest.jurisdiction_code, rest.fiscal_year, rest.document_kind), subject_id: node_id, parent_subject_id: parent_node_id, level: ({ 款: 'kan', 項: 'kou', 目: 'moku' } as Record<string, string>)[String(node_kind)] ?? node_kind })
const toDetail = ({ node_id, parent_node_id, axis, is_subject: _, ...rest }: Row) => ({ ...rest, expenditure_id: expenditureId(rest.jurisdiction_code, rest.fiscal_year, rest.document_kind), detail_id: node_id, parent_detail_id: null, subject_id: parent_node_id, breakdown: axis === '備考' ? 'project' : axis === '節' ? 'setsu' : 'other', depth: 1 })
const printed = (name: unknown) => ({ code: null, name: String(name ?? '') })
const locationOf = ({ source_page, amount_source_page, ...rest }: Record<string, unknown>) => ({ ...rest, location: { format: 'pdf', name: { page: source_page, box: null }, amount: { page: amount_source_page, box: null } } })
const named = ({ jurisdiction_code, fiscal_year, document_kind, account_name: _, expenditure_id: __, subject_id, parent_subject_id, detail_id, parent_detail_id: ___, name, ...n }: Record<string, unknown>) => {
  const root = expenditureOf({ jurisdiction_code, fiscal_year, document_kind })
  const subject = (sid: unknown) => (sid ? `${root}/subjects/${sid}` : null)
  return detail_id ? { ...n, name: `${root}/details/${detail_id}`, display_name: name, subject: subject(subject_id), parent_detail: null } : { ...n, name: subject(subject_id), display_name: name, parent_subject: subject(parent_subject_id) }
}
const subjectOut = ({ kan_name, kou_name, ...n }: Record<string, unknown>) =>
  locationOf({ ...named(n), ...(n.level === 'kan' ? {} : { kan: printed(kan_name) }), ...(n.level === 'moku' ? { kou: kou_name == null ? null : printed(kou_name) } : {}) })
const detailOut = ({ kan_name, kou_name, breakdown, ...n }: Record<string, unknown>) =>
  locationOf({ ...named(n), kan: printed(kan_name), kou: kou_name == null ? null : printed(kou_name), moku: null, breakdown: breakdown === 'setsu' ? { kind: 'setsu', setsu: null } : { kind: breakdown } })
const subjectSearch = searchBody('search_expenditure_subjects')
const detailSearch = searchBody('search_expenditure_details')

const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message })
const web = (call: (op: string, input: never) => { ok: true; value: unknown } | ReturnType<typeof fail>): Pick<Env, 'WEB'> => ({
  WEB: { call: async (name, input) => call(name, input as never) as never, tools: async () => [] },
})

const TOKYO = { prefecture_code: '13', prefecture_name: '東京都', prefecture_slug: 'tokyo', official_url: null }
const SLUGS: Record<string, string> = { '131148': 'nakano' }

function fixtureApi({ code = '131148', name = '中野区', extraNodes = [] as Row[], documents = ['settlement'] } = {}) {
  const rows = [...new Map([...Object.values(CHILDREN).flatMap((axes) => Object.values(axes).flat()), ...KAN, ...MOKU_2025, ...MOKU_2024, ...extraNodes].map((n): [string, Row] => [n.node_id, { ...n, jurisdiction_code: code }])).values()]
  const subjects = rows.filter((n) => n.is_subject).map(toSubject) as Record<string, unknown>[]
  const details = rows.filter((n) => !n.is_subject).map(toDetail) as Record<string, unknown>[]
  const jurisdictions = [
    { name: `jurisdictions/${code}`, display_name: name, slug: SLUGS[code] ?? 'fixture', ...TOKYO },
    { name: 'jurisdictions/131016', display_name: '千代田区', slug: 'chiyoda', ...TOKYO },
    { name: 'jurisdictions/130001', display_name: '東京都', slug: 'tokyo', ...TOKYO },
  ]
  const expenditures = [2024, 2025].flatMap((fiscal_year) => documents.map((document_kind) => ({ name: `jurisdictions/${code}/expenditures/${expenditureId(code, fiscal_year, document_kind)}`, fiscal_year, document_kind, account_name: '一般会計' })))
  type Input = { name?: string; parent?: string; prefecture_code?: string; slug?: string; code?: string; page_size?: number; page_token?: string }
  const page = <T,>(key: string, hits: T[], { page_size = 100, page_token }: Input) => {
    const at = Number(page_token?.replace('p', '') ?? 0)
    return { ok: true as const, value: { [key]: hits.slice(at, at + page_size), next_page_token: at + page_size < hits.length ? `p${at + page_size}` : null } }
  }
  const search = (kind: 'subjects' | 'details', { parent = 'jurisdictions/-/expenditures/-', ...input }: Input) => {
    const [, j, , e] = parent.split('/')
    const parsed = (kind === 'subjects' ? subjectSearch : detailSearch).safeParse(input)
    if (!parsed.success) return fail(400, 'INVALID_ARGUMENT', parsed.error.message)
    const body = parsed.data
    const matches = (kind === 'subjects' ? subjects : details).filter((n) => (j === '-' || n.jurisdiction_code === j) && (e === '-' || n.expenditure_id === e) && Number(n.fiscal_year) >= body.fiscal_year.min && Number(n.fiscal_year) <= body.fiscal_year.max && Object.entries(body.where ?? {}).every(([key, cond]) => {
      const eq = (cond as { eq?: unknown } | undefined)?.eq
      return eq === undefined || (Array.isArray(eq) ? eq.includes(n[key]) : eq === n[key])
    })).sort((a, b) => Number(b.amount_yen ?? 0) - Number(a.amount_yen ?? 0))
    const offset = Number(body.page_token?.slice(8) ?? 0)
    return { ok: true as const, value: { [kind]: matches.slice(offset, offset + body.page_size).map(kind === 'subjects' ? subjectOut : detailOut), next_page_token: offset + body.page_size < matches.length ? `fixture_${offset + body.page_size}` : null, origins: [{ origin_id: 'o1', title: '令和7年度決算書' }] } }
  }
  return web((op, input: Input) => {
    if (op === 'list_jurisdictions') return page('jurisdictions', jurisdictions.filter((j) => j.name.startsWith(`jurisdictions/${input.code ?? input.prefecture_code ?? ''}`) && (input.slug === undefined || j.slug === input.slug)), input)
    if (op === 'get_jurisdiction') {
      const j = jurisdictions.find((x) => x.name === input.name)
      return j ? { ok: true, value: j } : fail(404, 'NOT_FOUND', '')
    }
    if (['list_expenditures', 'list_evaluations'].includes(op) && input.parent !== 'jurisdictions/-' && !jurisdictions.some((j) => j.name === input.parent)) return fail(404, 'NOT_FOUND', '')
    if (op === 'list_expenditures') return page('expenditures', expenditures.filter((e) => input.parent === 'jurisdictions/-' || e.name.startsWith(`${input.parent}/`)), input)
    if (op === 'list_evaluations') return page('evaluations', [], input)
    if (op === 'search_expenditure_subjects') return search('subjects', input)
    if (op === 'search_expenditure_details') return search('details', input)
    return fail(404, 'NOT_FOUND', op)
  })
}
const API = fixtureApi()
const DOWN = web(() => fail(500, 'INTERNAL', 'x'))
const env: Env = { ...API, VIEW_RATE_LIMIT: { limit: async () => ({ success: true }) } }
const get = (path: string, e: Env = env) => fetchRoute(new Request(`https://fudoki.dev${path}`), e)
const view = async (path: string, e: Env = env) => {
  const v = await resolveJurisdiction(e, path)
  if (v?.kind !== 'page') throw new Error(`${path} は個別ページにならなかった`)
  return v.data
}
const canonical = (h: Head) => h.link.find((l) => l.rel === 'canonical')?.href

test('formatYen は1万円未満を円、1億円未満を万円、それ以上を億円で出す', () => {
  const cases: [number, string][] = [
    [0, '0円'],
    [1_000, '1,000円'],
    [9_999, '9,999円'],
    [10_000, '1万円'],
    [40_959_000, '4,096万円'],
    [100_000_000, '1億円'],
    [20_238_266_000, '202億円'],
    [-3_000, '-3,000円'],
    [-3_000_000, '-300万円'],
  ]
  expect(cases.map(([yen]) => formatYen(yen))).toEqual(cases.map(([, text]) => text))
})

describe('自治体の個別ページ', () => {
  test('API に繋がらないときは投げて（頁は 502）、sitemap は入口・紹介・まち比べだけで答える', async () => {
    await expect(resolveJurisdiction(DOWN, '/tokyo/nakano')).rejects.toThrow()
    await expect(homeEntries(DOWN)).rejects.toThrow()
    const sitemap = await get('/sitemap.xml', DOWN)
    expect(sitemap.status).toBe(200)
    const xml = await sitemap.text()
    expect(xml).not.toContain('https://fudoki.dev/jurisdictions')
    expect(xml).not.toContain('https://fudoki.dev/assistant')
    expect(xml).toContain('<loc>https://fudoki.dev/compare</loc>')
    expect(xml).toContain('<loc>https://fudoki.dev/compare/debt-per-person</loc>')
  })
  test('ほかの自治体には、決算を収録している自治体だけを並べる', async () => {
    const empty = await resolveJurisdiction(env, '/tokyo/chiyoda')
    expect(empty?.kind).toBe('empty')
    expect((empty as { neighbors: { name: string }[] }).neighbors.map((n) => n.name)).toEqual(['中野区'])
    const nakano = await view('/tokyo/nakano')
    expect(nakano.neighbors).toEqual([])
    expect(nakano.prefecturePath).toBeNull()
  })
})

describe('頁の path から自治体を引く', () => {
  const row = (code: string, slug: string) => ({ name: `jurisdictions/${code}`, slug, prefecture_slug: 'tochigi' })
  const asked: unknown[] = []
  const call = (async (_: string, input: { slug?: string; code?: string }) => {
    asked.push(input)
    return { jurisdictions: [row('090000', 'tochigi'), row('092037', 'tochigi')].filter((j) => (input.code ? j.name.endsWith(input.code) : j.slug === input.slug)) }
  }) as unknown as ApiCall
  const at = async (path: string) => (await jurisdictionAt(call, path))?.name ?? null
  test('都道府県と同じローマ字の市を取り違えず、自治体コードの path も受ける', async () => {
    expect(await at('/tochigi')).toBe('jurisdictions/090000')
    expect(await at('/tochigi/tochigi')).toBe('jurisdictions/092037')
    expect(await at('/tochigi/092037')).toBe('jurisdictions/092037')
    expect(await at('/tochigi/090000')).toBeNull()
    expect(await at('/tochigi/sano')).toBeNull()
  })
  test('都道府県で始まらない path と、ローマ字でもコードでもない名前は API を呼ばない', async () => {
    asked.length = 0
    for (const path of ['/wp-admin/setup', '/tochigi/a.php', '/tochigi/Sano', `/tochigi/${'a'.repeat(51)}`]) expect(await at(path)).toBeNull()
    expect(asked).toEqual([])
  })
})

describe('お金の流れ', () => {
  test('全款を返し、1000件を超える項と目・節を省略しない', async () => {
    const north: Env = { ...env, ...fixtureApi({ code: '131172', name: '北区', extraNodes: Array.from({ length: 1001 }, (_, i) => node({ node_id: id(1000 + i), parent_node_id: id(2), node_kind: '項', name: `追加項${i}`, amount_yen: 0, fiscal_year: 2025 })) }) }
    const flows = await loadFlow(north, '131172', 2025, 'setsu')
    expect(flows).toHaveLength(2)
    expect(flows.find((flow) => flow.kan.id === id(2))!.kou).toHaveLength(1002)
    expect(flows.find((flow) => flow.kan.id === id(1))!.kou[0]!.moku[0]!.setsu).toHaveLength(2)
  })

  test('印字のない項金額と印字された0円を区別して返す', async () => {
    const missing: Env = { ...env, ...fixtureApi({ code: '132012', name: '八王子市', extraNodes: [
      node({ node_id: id(20), parent_node_id: id(1), node_kind: '項', name: '子ども費', amount_yen: null, fiscal_year: 2025 }),
      node({ node_id: id(21), parent_node_id: id(2), node_kind: '項', name: '総務管理費', amount_yen: 0, fiscal_year: 2025 }),
    ] }) }
    for (const depth of ['kou', 'moku']) {
      const flows = await loadFlow(missing, '132012', 2025, depth as FlowDepth)
      expect(flows.find((flow) => flow.kan.id === id(1))!.kou[0]!.amountMissing).toBe(true)
      expect(flows.find((flow) => flow.kan.id === id(2))!.kou[0]!.amountMissing).toBeUndefined()
      expect(flows.find((flow) => flow.kan.id === id(2))!.kou[0]!.yen).toBe(0)
    }
  })
  test('決算の要約は印字の款を金額の多い順に並べ、総額は款の和になる', async () => {
    const summary = await loadSettlementSummary({ ...env, ...fixtureApi({ code: '132012', name: '八王子市' }) }, '132012', 2025)
    expect(summary.kan.length).toBeGreaterThan(1)
    expect(summary.kan.map((k) => k.yen)).toEqual(summary.kan.map((k) => k.yen).sort((a, b) => b - a))
    expect(summary.yen).toBe(summary.kan.reduce((s, k) => s + k.yen, 0))
  })
})

describe('自治体の検索（/api/jurisdictions）', () => {
  test('語に当たる自治体だけを返し、引数の形が違えば 400、流量の binding が無ければ 503', async () => {
    const hits = (await (await get('/api/jurisdictions?name=中野')).json()) as { entries: { name: string; path: string }[]; next: string | null }
    expect(hits.entries.map((h) => [h.name, h.path])).toEqual([['中野区', '/tokyo/nakano']])
    expect(hits.next).toBeNull()
    expect(await (await get('/api/jurisdictions?name=存在しない')).json()).toEqual({ entries: [], next: null })
    expect(await (await get('/api/jurisdictions?name=&cursor=1')).json()).toEqual({ entries: [], next: null })
    expect((await get('/api/jurisdictions?name=中野&cursor=a%2Fb')).status).toBe(400)
    expect((await get('/api/jurisdictions?name=中野&cursor=p1')).status).toBe(400)
    expect((await get(`/api/jurisdictions?name=中野&cursor=${'a'.repeat(513)}`)).status).toBe(400)
    expect(((await (await get('/api/jurisdictions?code=131148')).json()) as { name: string }[]).map((h) => h.name)).toEqual(['中野区'])
    expect(await (await get('/api/jurisdictions?code=131016')).json()).toEqual([])
    expect(await (await get('/api/jurisdictions?code=131024')).json()).toEqual([])
    expect((await get('/api/jurisdictions?code=nakano')).status).toBe(400)
    expect((await get(`/api/jurisdictions?name=${'あ'.repeat(51)}`)).status).toBe(400)
    expect((await get('/api/jurisdictions?q=中野')).status).toBe(400)
    expect((await get('/api/jurisdictions?name=中野', API)).status).toBe(503)
  })
})

describe('事業の読み込み（/api/projects）', () => {
  const H = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const query = { code: '131148', year: 2025, kind: 'settlement', filter: 'all' }
  const post = (body: unknown, e: Env = env) => fetchRoute(new Request('https://fudoki.dev/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }), e)
  test('内部の RPC で読み、引数の形が違えば 400、流量の binding が無ければ 503', async () => {
    const seen: unknown[] = []
    const WEB: Env['WEB'] = {
      call: async (name, input) => (seen.push([name, input]), { ok: true, value: { project_years: [], next_page_token: null } as never }),
      tools: async () => [],
    }
    const ok = await post({ query }, { ...env, WEB })
    expect(ok.status).toBe(200)
    expect(await ok.json()).toEqual({ rows: [], next: null })
    expect(seen.map((s) => (s as [string])[0])).toEqual(['search_project_years'])
    expect((await post({ query: { ...query, code: 'nakano' } })).status).toBe(400)
    expect((await post({ query: { ...query, subjects: ['x'] } })).status).toBe(400)
    expect((await post({ query, token: 'a'.repeat(513) })).status).toBe(400)
    expect((await get(`/api/projects/${H}?year=2025&kind=other`)).status).toBe(400)
    expect((await get('/api/projects/xyz?year=2025&kind=settlement')).status).toBe(400)
    expect((await get(`/api/projects?detail=${H}&year=20255&kind=initial`)).status).toBe(400)
    expect((await post({ query }, API)).status).toBe(503)
  })
  test('まちの札（/api/jurisdictions/:code）は形が違えば 400、未収録・頁に無い年度は 404、API に繋がらなければ 502', async () => {
    expect((await get('/api/jurisdictions/nakano?year=2025')).status).toBe(400)
    expect((await get('/api/jurisdictions/131148?year=25')).status).toBe(400)
    expect((await get('/api/jurisdictions/131016')).status).toBe(404)
    expect((await get('/api/jurisdictions/131024')).status).toBe(404)
    expect((await get('/api/jurisdictions/131148?year=1999')).status).toBe(404)
    expect((await get('/api/jurisdictions/131148?year=2025', { ...env, ...DOWN })).status).toBe(502)
  })
})

describe('最初の画面に要らない分', () => {
  test('事業の行の事業の ID（/api/jurisdictions/:code/:year/project-links）は形・資料の種類・内訳の ID が違えば 400、流量の binding が無ければ 503', async () => {
    const id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
    expect((await get(`/api/jurisdictions/nakano/2025/project-links?kind=initial&detail=${id}`)).status).toBe(400)
    expect((await get(`/api/jurisdictions/131148/2025/project-links?kind=other&detail=${id}`)).status).toBe(400)
    expect((await get('/api/jurisdictions/131148/2025/project-links?kind=initial')).status).toBe(400)
    expect((await get('/api/jurisdictions/131148/2025/project-links?kind=initial&detail=x')).status).toBe(400)
    expect((await get(`/api/jurisdictions/131148/2025/project-links?kind=initial&${Array.from({ length: 101 }, (_, i) => `detail=${i.toString(16).padStart(64, '0')}`).join('&')}`)).status).toBe(400)
    expect((await get(`/api/jurisdictions/131148/2025/project-links?kind=initial&detail=${id}`, API)).status).toBe(503)
  })
})

describe('町の頁の URL の振り分け', () => {
  const town = new Hono<{ Bindings: Env }>()
  const ok = (p: unknown) => Response.json(p)
  town.get('/:prefecture/finance', async (c) => ok(await financeProps(c, townPlace(c))))
  town.get('/:prefecture/:name/finance', async (c) => ok(await financeProps(c, townPlace(c))))
  town.get('/:prefecture/:name/budget', (c) => toLatest(c, townPlace(c), 'money'))
  town.get('/:prefecture/:name/settlement', (c) => toLatest(c, townPlace(c), 'settled'))
  town.get('/:prefecture/:name/projects', async (c) => {
    const place = placeOf(c)
    return place.year === undefined ? toLatest(c, place.path, 'projects') : ok(await projectsProps(c, place))
  })
  town.get('/:prefecture/:name/fields/:field', (c) => toProjects(c, placeOf(c)))
  town.get('/:prefecture/:name/:year/fields/:field', (c) => toProjects(c, placeOf(c)))
  town.get('/:prefecture/:name/:year/finance', () => new Response(null, { status: 404 }))
  town.get('/:prefecture/:name/:year', (c) => toYear(c, placeOf(c)))
  town.get('/:prefecture/:name', async (c) => {
    const place = placeOf(c)
    return place.year === undefined ? ok(await hubProps(c, place.path)) : toYear(c, place)
  })
  const settledOnly: Env = { ...fixtureApi(), VIEW_RATE_LIMIT: env.VIEW_RATE_LIMIT }
  const withBudget: Env = { ...fixtureApi({ documents: ['initial', 'settlement'] }), VIEW_RATE_LIMIT: env.VIEW_RATE_LIMIT }
  const open = async (path: string, e: Env) => {
    const res = await town.request(`https://fudoki.dev${path}`, {}, e)
    return `${res.status} ${res.headers.get('Location') ?? ''}`.trim()
  }
  test.each([
    ['/tokyo/nakano/budget', withBudget, '301 /tokyo/nakano/2025/budget'],
    ['/tokyo/nakano/settlement', withBudget, '301 /tokyo/nakano/2025/settlement'],
    ['/tokyo/nakano/projects', withBudget, '301 /tokyo/nakano/2025/projects'],
    ['/tokyo/nakano/2025', withBudget, '301 /tokyo/nakano/2025/budget'],
    ['/tokyo/nakano/2025', settledOnly, '301 /tokyo/nakano/2025/settlement'],
    ['/tokyo/nakano/fields/other', withBudget, '301 /tokyo/nakano/2025/projects'],
    ['/tokyo/nakano/2024/fields/other', withBudget, '301 /tokyo/nakano/2024/projects'],
    ['/tokyo/nakano/2025/finance', withBudget, '404'],
    ['/tokyo/2025/finance', withBudget, '404'],
    ['/tokyo/nakano/1999', withBudget, '301 /tokyo/nakano/1999/settlement'],
    ['/tokyo/nakano/abc', withBudget, '404'],
    ['/tokyo/nakano?account=x', withBudget, '404'],
    ['/tokyo/nakano/finance?account=x', withBudget, '404'],
    ['/tokyo/nakano/2025/projects?account=x', withBudget, '404'],
  ] as const)('%s', async (path, e, want) => {
    expect(await open(path, e)).toBe(want)
  })
})
