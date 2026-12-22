import { expect, test } from 'bun:test'
import { createApp, tools } from './app'
import { authedApp, charId, insertJurisdiction, insertSubject, testAssemblyDb, testDb, testId } from './testing'
import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import { assistantTools, callAssistantTool, callWebOp, WEB_OPS } from './web-ops'

const rpcBody = async (res: Response) => {
  const text = await res.text()
  const data = /^data: (.*)$/m.exec(text)
  return JSON.parse(data ? data[1]! : text)
}

const setup = () => {
  const { db, sqlite } = testDb()
  insertJurisdiction(sqlite, { jurisdiction_code: '131091', name: '品川区' })
  return { env: { DB: db, ASSEMBLY_DB: testAssemblyDb().db }, sqlite }
}

test('web の内部の口は自治体を引ける', async () => {
  const { env } = setup()
  const list = await callWebOp(env, 'list_jurisdictions', { display_name: '品川' })
  expect(list.ok && (list.value as { jurisdictions: { display_name: string }[] }).jurisdictions.map((j) => j.display_name)).toEqual(['品川区'])
  const one = await callWebOp(env, 'get_jurisdiction', { name: 'jurisdictions/131091' })
  expect(one.ok && (one.value as { name: string; display_name: string })).toMatchObject({ name: 'jurisdictions/131091', display_name: '品川区' })
})

test('web の内部の口の操作は公開の tool を名前で引いたもの。COFOG を足した3つだけが違う', () => {
  const all = [jurisdictionTools, expenditureTools, revenueTools, evaluationTools, projectTools, assemblyTools].flatMap((g) => Object.values(g))
  expect(Object.keys(WEB_OPS).sort()).toEqual(all.map((t) => t.name).sort())
  expect(tools.map((t) => t.name)).toEqual(Object.keys(WEB_OPS))
  expect(all.filter((t) => Object.getOwnPropertyDescriptor(WEB_OPS, t.name)?.value !== t).map((t) => t.name).sort()).toEqual(['get_expenditure_subject', 'search_expenditure_subjects', 'search_project_years'])
})

test('COFOG は web の内部の口だけが返し、絞れる。公開の REST・MCP・アシスタントの tool には出さず、絞り込みも断る', async () => {
  const { env, sqlite } = setup()
  const [E, K, M, N] = ['e', 'c', 'a', 'b'].map((c) => charId(c)) as [string, string, string, string]
  const root = { jurisdiction_code: '131091', fiscal_year: 2025, document_kind: 'settlement', account_name: '一般会計', account_kind: '一般会計', total_yen: 3 }
  sqlite.query(`INSERT INTO expenditure (expenditure_id, ${Object.keys(root).join(', ')}) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(E, ...Object.values(root))
  insertSubject(sqlite, { expenditure_id: E, subject_id: K, level: 'kan', name: '民生費', amount_yen: 3, origin_id: 'o1' })
  insertSubject(sqlite, { expenditure_id: E, subject_id: M, parent_subject_id: K, level: 'moku', name: '児童福祉総務費', amount_yen: 2, cofog_status: 'assigned', cofog_code: '10.4', origin_id: 'o1' })
  insertSubject(sqlite, { expenditure_id: E, subject_id: N, parent_subject_id: K, level: 'moku', name: '諸費', amount_yen: 1, cofog_status: 'unclassifiable', origin_id: 'o1' })
  const parent = `jurisdictions/131091/expenditures/${E}`
  const query = { document_kind: 'settlement', fiscal_year: { min: 2025, max: 2025 } }
  const classified = { ...query, where: { cofog_code: { is_null: false } } }

  type Subject = { name: string; cofog?: unknown }
  const cofogs = (r: Awaited<ReturnType<typeof callWebOp>>) => (r.ok ? (r.value as { subjects: Subject[] }).subjects.map((s) => s.cofog) : r)
  expect(cofogs(await callWebOp(env, 'search_expenditure_subjects', { ...query, order_by: [{ column: 'amount_yen', desc: true }] }))).toEqual([undefined, { status: 'assigned', code: '10.4' }, { status: 'unclassifiable' }])
  expect(cofogs(await callWebOp(env, 'search_expenditure_subjects', classified))).toEqual([{ status: 'assigned', code: '10.4' }])
  const one = await callWebOp(env, 'get_expenditure_subject', { name: `${parent}/subjects/${M}` })
  expect(one.ok && (one.value as Subject).cofog).toEqual({ status: 'assigned', code: '10.4' })

  const app = authedApp()
  const rest = (path: string, body?: unknown) => app.request(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}, env)
  for (const res of [await rest(`/v1/${parent}/subjects/${M}`), await rest(`/v1/${parent}/subjects`), await rest(`/v1/${parent}/subjects:search`, query)]) {
    expect(res.status).toBe(200)
    expect(await res.text()).not.toContain('cofog')
  }
  expect((await rest(`/v1/${parent}/subjects:search`, classified)).status).toBe(400)
  expect((await rest(`/v1/${parent}/subjects:search`, { ...query, order_by: [{ column: 'cofog_code' }] })).status).toBe(400)

  const mcp = async (method: string, params: unknown) => {
    const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }
    return (await rpcBody(await app.request('/mcp', { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) }, env))) as { result: { isError?: boolean; structuredContent?: { subjects: unknown[] } } }
  }
  expect(JSON.stringify(await mcp('tools/list', {}))).not.toMatch(/cofog/i)
  const found = await mcp('tools/call', { name: 'search_expenditure_subjects', arguments: query })
  expect(found.result.structuredContent?.subjects).toHaveLength(3)
  expect(JSON.stringify(found)).not.toContain('cofog')
  expect((await mcp('tools/call', { name: 'search_expenditure_subjects', arguments: classified })).result.isError).toBe(true)

  expect(JSON.stringify(assistantTools())).not.toMatch(/cofog/i)
  expect(JSON.stringify(await callAssistantTool(env, 'search_expenditure_subjects', query))).not.toContain('cofog')
  expect(await callAssistantTool(env, 'search_expenditure_subjects', classified)).toMatchObject({ ok: false, status: 400 })
})

test('無い操作・形の違う入力・収録の無い自治体は投げずに公開の REST と同じ status で返す', async () => {
  const { env } = setup()
  expect(await callWebOp(env, 'drop_tables', {})).toMatchObject({ ok: false, status: 404 })
  expect(await callWebOp(env, '__proto__', {})).toMatchObject({ ok: false, status: 404 })
  expect(await callWebOp(env, 'list_jurisdictions', { unknown: 1 })).toMatchObject({ ok: false, status: 400, code: 'INVALID_ARGUMENT' })
  expect(await callWebOp(env, 'get_jurisdiction', { name: 'jurisdictions/131016' })).toMatchObject({ ok: false, status: 404, code: 'NOT_FOUND' })
})

test('kill switch が off なら内部の口も止める', async () => {
  const { env, sqlite } = setup()
  sqlite.query(`UPDATE control SET value = 'off' WHERE key = 'serving'`).run()
  expect(await callWebOp(env, 'list_jurisdictions', {})).toMatchObject({ ok: false, status: 503 })
  expect(await callAssistantTool(env, 'list_jurisdictions', {})).toMatchObject({ ok: false, status: 503 })
})

test('アシスタントの tool は公開の /mcp の tool と同じ名前・説明・入力', async () => {
  const { env } = setup()
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  const init = { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' }, body }
  const pub = ((await rpcBody(await createApp().fetch(new Request('https://api.fudoki.dev/mcp', init), env))) as { result: { tools: { name: string; description: string; inputSchema: unknown }[] } }).result.tools
  const defs = assistantTools()
  const byName = new Map(defs.map((d) => [d.name, d]))
  expect(defs.map((d) => d.name).sort()).toEqual(pub.map((t) => t.name).sort())
  expect(defs.map((d) => d.name).sort()).toEqual(tools.map((t) => t.name).sort())
  for (const t of pub) expect(byName.get(t.name)).toMatchObject({ description: t.description, inputSchema: { type: 'object' } })
})

test('アシスタントの tool は結果を返し、公開の tool に無い名前は 404', async () => {
  const { env } = setup()
  const r = await callAssistantTool(env, 'list_jurisdictions', { display_name: '品川' })
  expect(r.ok && (r.value.value as { jurisdictions: { display_name: string }[] }).jurisdictions.map((j) => j.display_name)).toEqual(['品川区'])
  expect(await callAssistantTool(env, 'get_jurisdiction', { name: 'jurisdictions/131091' })).toMatchObject({ ok: true })
  expect(await callAssistantTool(env, 'drop_tables', {})).toMatchObject({ ok: false, status: 404 })
  expect(await callAssistantTool(env, 'list_jurisdictions', { unknown: 1 })).toMatchObject({ ok: false, status: 400 })
  expect(await callAssistantTool(env, 'get_expenditure_line', { line_id: charId('a') })).toMatchObject({ ok: false, status: 404 })
  expect(await callWebOp(env, 'get_expenditure_subject', { name: `jurisdictions/131091/expenditures/${charId('b')}/subjects/${charId('a')}` })).toMatchObject({ ok: false, status: 404, code: 'NOT_FOUND' })
})

test('アシスタントの tool は次の質問の候補を結果と分けて返し、候補を出さない tool では空', async () => {
  const { env, sqlite } = setup()
  insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
  insertSubject(sqlite, { subject_id: testId('n1'), name: '総務費', level: 'kan', amount_yen: 100 })
  insertSubject(sqlite, { subject_id: testId('n2'), name: '民生費', level: 'kan', amount_yen: 900 })
  insertSubject(sqlite, { subject_id: testId('n1m'), parent_subject_id: testId('n1'), name: '庁舎管理費', level: 'moku', amount_yen: 100 })
  insertSubject(sqlite, { subject_id: testId('n2m'), parent_subject_id: testId('n2'), name: '社会福祉費', level: 'moku', amount_yen: 900 })
  const r = await callAssistantTool(env, 'search_expenditure_subjects', { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, where: { level: { eq: ['kan'] } } })
  expect(r.ok && r.value.suggestions).toEqual([
    { label: '「民生費」の内訳を見る', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」の内訳を見せて' },
    { label: '「民生費」を他の年度と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の年度と比べて' },
    { label: '「民生費」を他の自治体と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の自治体と比べて' },
  ])
  expect(JSON.stringify(r.ok && r.value.value)).not.toContain('の内訳を見る')
  expect(await callAssistantTool(env, 'list_jurisdictions', {})).toMatchObject({ ok: true, value: { suggestions: [] } })
})
