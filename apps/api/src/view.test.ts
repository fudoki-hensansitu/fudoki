import { beforeEach, describe, expect, test } from 'bun:test'
import { createApp, RENDER_RESULT_TEXT } from './app'
import type { Db } from './shared/repository/db'
import type { Database } from 'bun:sqlite'
import { insertJurisdiction, insertOrigin, insertSubject, testDb } from './testing'
import { VIEW_HTML, VIEW_URI } from './gen/view'
import { tools as operations } from './app'
import { SUGGESTIONS_META_KEY } from '../../../packages/fiscal/suggestions'

let db: Db
let sqlite: Database
const app = createApp()

const rpc = async (method: string, params: unknown = {}) => {
  const res = await app.request(
    '/mcp',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    },
    { DB: db }
  )
  const text = await res.text()
  const data = /^data: (.*)$/m.exec(text)
  return JSON.parse(data ? data[1]! : text)
}

beforeEach(() => {
  ;({ db, sqlite } = testDb())
})

describe('MCP Apps の View', () => {
  test('View を指すのは描画 tool だけで、データ tool は _meta.ui を持たない', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; _meta?: Record<string, unknown> }[]
    const withView = tools.filter((t) => t._meta).map((t) => t.name)
    expect(withView).toEqual(['render_expenditure_view'])
    expect(tools.find((t) => t.name === 'render_expenditure_view')!._meta).toEqual({ ui: { resourceUri: VIEW_URI }, 'ui/resourceUri': VIEW_URI })
    for (const name of ['get_expenditure_line', 'list_jurisdictions', 'search_expenditure_subjects', 'search_expenditure_details']) expect(tools.some((t) => t.name === name)).toBe(true)
  })

  test('どの tool も title を最上位と annotations の両方に持ち、読み取り専用と宣言する（Claude の提出画面の検査）', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; title?: string; annotations?: { title?: string; readOnlyHint?: boolean } }[]
    expect(tools.length).toBeGreaterThan(0)
    for (const t of tools) {
      expect(t.title, t.name).toBeTruthy()
      expect(t.annotations?.title, t.name).toBe(t.title)
      expect(t.annotations?.readOnlyHint, t.name).toBe(true)
    }
  })

  test('Directory exposes stable tool names with English capability descriptions', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; title: string; description: string; inputSchema: { properties: Record<string, { enum?: string[] }> } }[]
    expect(tools.map((t) => t.name).sort()).toEqual([
      'get_assembly_meeting', 'get_assembly_topic', 'get_assembly_trend', 'get_evaluation', 'get_evaluation_sheet', 'get_expenditure_line', 'get_project', 'get_revenue', 'get_revenue_line', 'list_assembly_meetings', 'list_assembly_members', 'list_assembly_topics', 'list_evaluations', 'list_expenditures', 'list_jurisdictions',
      'render_expenditure_view', 'search_evaluation_sheets', 'search_expenditure_details', 'search_expenditure_subjects',
      'search_projects',
      'search_revenue_details',
      'search_revenue_subjects',
    ])
    for (const t of tools) {
      expect(t.title).toMatch(/[A-Za-z]+ [A-Za-z]+/)
      expect(t.description).toMatch(/^[A-Z][a-z]+ /)
    }
    // Data tool descriptions stay independent of the optional View.
    for (const op of operations) expect(tools.find((t) => t.name === op.name)!.description).toBe(op.description)
    const renderer = tools.find((t) => t.name === 'render_expenditure_view')!
    expect(renderer.inputSchema.properties.tool!.enum).toEqual(['search_expenditure_subjects', 'search_expenditure_details', 'get_expenditure_line'])
    expect(renderer.description).toContain('tables and charts in clients that support MCP Apps')
    expect(renderer.description).toContain('structuredContent')
    expect(renderer.description).toContain('text acknowledgement')
    expect(renderer.description).not.toMatch(/\b(answer|commentary|repeat|minimal)\b/i)
  })

  test('data-tool text preserves figures and sources; renderer retains matching structured data', async () => {
    // No UI capability is advertised. Ignoring _meta and structuredContent must still leave usable data.
    const init = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'text-only', version: '1' } })).result
    expect(init.instructions).not.toContain('Answer with')
    expect(init.instructions).not.toContain('when an MCP Apps View is unavailable')
    insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
    insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/settlement.pdf', sha256: 'abc123' })
    const subjectId = 'a'.repeat(64)
    insertSubject(sqlite, { subject_id: subjectId, name: '総務費', level: '款', amount_yen: 123456, origin_id: 'o1' })
    const calls = [
      { name: 'search_expenditure_subjects', arguments: { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } } },
      { name: 'get_expenditure_line', arguments: { line_id: subjectId } },
    ]
    for (const call of calls) {
      const direct = (await rpc('tools/call', call)).result
      expect(direct.isError).toBeUndefined()
      const text = JSON.parse(direct.content[0].text)
      expect(text).toEqual(direct.structuredContent)
      const node = text.line ?? text.subjects[0]
      expect(node).toMatchObject({ name: '総務費', amount_yen: 123456, fiscal_year: 2024, document_kind: 'settlement', origin_id: 'o1' })
      expect(text.origins).toContainEqual(expect.objectContaining({ title: '決算書', url: 'https://example.test/settlement.pdf', sha256: 'abc123' }))
      const rendered = (await rpc('tools/call', { name: 'render_expenditure_view', arguments: { tool: call.name, arguments: call.arguments } })).result
      expect(rendered.structuredContent).toEqual(text)
      expect(rendered._meta).toEqual(direct._meta)
      expect(rendered.content).toEqual([{ type: 'text', text: RENDER_RESULT_TEXT }])
    }
  })

  test('描画 tool はデータ tool と同じ結果を返し、入力が不正なら isError', async () => {
    insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
    insertSubject(sqlite, { subject_id: 'n1', name: '総務費', level: '款', amount_yen: 100 })
    const args = { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } }
    const direct = (await rpc('tools/call', { name: 'search_expenditure_subjects', arguments: args })).result
    const rendered = (await rpc('tools/call', { name: 'render_expenditure_view', arguments: { tool: 'search_expenditure_subjects', arguments: args } })).result
    expect(rendered.structuredContent).toEqual(direct.structuredContent)
    // データは structuredContent だけで返し、text に同じ内容を写さない（会話の文脈を膨らませないため）
    expect(rendered.content).toEqual([{ type: 'text', text: RENDER_RESULT_TEXT }])
    expect(rendered._meta).toEqual(direct._meta)
    const bad = (await rpc('tools/call', { name: 'render_expenditure_view', arguments: { tool: 'get_expenditure_line', arguments: {} } })).result
    expect(bad.isError).toBe(true)
    // 自治体の一覧は View を持たず、描画 tool では呼べない
    const noView = (await rpc('tools/call', { name: 'render_expenditure_view', arguments: { tool: 'list_jurisdictions', arguments: {} } })).result
    expect(noView.isError).toBe(true)
  })

  test('描画 tool は、結果の自治体コードに対応する自治体名を _meta にだけ載せる', async () => {
    insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
    insertSubject(sqlite, { subject_id: 'n1', name: '総務費', level: '款', amount_yen: 100 })
    const res = (await rpc('tools/call', { name: 'render_expenditure_view', arguments: { tool: 'search_expenditure_subjects', arguments: { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } } } })).result
    expect(res._meta.jurisdictionNames).toEqual({ '132039': '武蔵野市' })
    expect(JSON.stringify(res.structuredContent)).not.toContain('武蔵野市')
  })

  test('結果の _meta に次の質問の候補を載せ、text と structuredContent には載せない', async () => {
    insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
    insertSubject(sqlite, { subject_id: 'n1', name: '総務費', level: '款', amount_yen: 100 })
    insertSubject(sqlite, { subject_id: 'n2', name: '民生費', level: '款', amount_yen: 900 })
    // 子を持つ款（末端でない）だけが内訳の候補になる
    insertSubject(sqlite, { subject_id: 'n1m', parent_subject_id: 'n1', name: '庁舎管理費', level: '目', amount_yen: 100 })
    insertSubject(sqlite, { subject_id: 'n2m', parent_subject_id: 'n2', name: '社会福祉費', level: '目', amount_yen: 900 })
    const args = { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 }, where: { level: { eq: ['款'] } } }
    const res = (await rpc('tools/call', { name: 'search_expenditure_subjects', arguments: args })).result
    expect(res._meta[SUGGESTIONS_META_KEY]).toEqual([
      { label: '「民生費」の内訳を見る', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」の内訳を見せて' },
      { label: '「民生費」を他の年度と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の年度と比べて' },
      { label: '「民生費」を他の自治体と比べる', prompt: '武蔵野市の2024年度決算（一般会計）の「民生費」を他の自治体と比べて' },
    ])
    expect(JSON.stringify(res.structuredContent)).not.toContain('の内訳を見る')
    expect(res.content[0].text).not.toContain('の内訳を見る')
    const list = (await rpc('tools/call', { name: 'list_jurisdictions', arguments: {} })).result
    expect(list._meta[SUGGESTIONS_META_KEY]).toBeUndefined()
  })

  test('resources/read で View の HTML を MCP Apps の MIME type で返す', async () => {
    const listed = (await rpc('resources/list')).result.resources
    expect(listed).toEqual([expect.objectContaining({ uri: VIEW_URI, mimeType: 'text/html;profile=mcp-app' })])
    const read = (await rpc('resources/read', { uri: VIEW_URI })).result
    expect(read.contents).toEqual([{ uri: VIEW_URI, mimeType: 'text/html;profile=mcp-app', text: VIEW_HTML, _meta: { ui: { prefersBorder: true, csp: { connectDomains: ['http://localhost'] } } } }])
  })

  test('View は外部の script を持たず、URI は中身ごとに変わる', () => {
    expect(VIEW_URI).toMatch(/^ui:\/\/fudoki\/view-[0-9a-f]{12}\.html$/)
    expect(VIEW_HTML).not.toMatch(/<script[^>]+src=/i)
    expect(VIEW_HTML).not.toMatch(/<link[^>]+href=/i)
  })
})
