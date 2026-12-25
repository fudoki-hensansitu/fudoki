import { beforeEach, describe, expect, test } from 'bun:test'
import type { Db } from './shared/repository/db'
import type { Database } from 'bun:sqlite'
import { authedApp, charId, insertJurisdiction, insertOrigin, insertSubject, testDb, testId } from './testing'
import { tools as operations } from './app'

let db: Db
let sqlite: Database
const app = authedApp()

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

describe('公開の MCP の tool', () => {
  test('どの tool もログインが要ると宣言する（ChatGPT がログインの画面を出す条件）', async () => {
    const tools = (await rpc('tools/list')).result.tools as { name: string; _meta?: Record<string, unknown> }[]
    expect(tools.length).toBeGreaterThan(0)
    for (const t of tools) expect(t._meta, t.name).toEqual({ securitySchemes: [{ type: 'oauth2', scopes: ['offline_access'] }] })
  })

  test('resource を出さない（MCP Apps の View はやめた）', async () => {
    const init = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } })).result
    expect(init.capabilities.resources).toBeUndefined()
    expect((await rpc('resources/list')).error).toBeDefined()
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
    expect(tools.map((t) => t.name).sort()).toEqual(operations.map((t) => t.name).sort())
    expect(tools.map((t) => t.name)).toContain('list_expenditure_subjects')
    expect(tools.map((t) => t.name)).not.toContain('get_expenditure_line')
    for (const t of tools) {
      expect(t.title).toMatch(/[A-Za-z]+ [A-Za-z]+/)
      expect(t.description).toMatch(/^[A-Z][a-z]+ /)
    }
    for (const op of operations) expect(tools.find((t) => t.name === op.name)!.description).toBe(op.description)
  })

  test('data-tool text preserves figures and sources', async () => {
    const init = (await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'text-only', version: '1' } })).result
    expect(init.instructions).not.toContain('Answer with')
    insertJurisdiction(sqlite, { jurisdiction_code: '132039', name: '武蔵野市' })
    insertOrigin(sqlite, { origin_id: 'o1', title: '決算書', url: 'https://example.test/settlement.pdf', sha256: 'a'.repeat(64) })
    const subjectId = charId('b')
    insertSubject(sqlite, { subject_id: subjectId, name: '総務費', level: 'kan', amount_yen: 123456, origin_id: 'o1' })
    insertSubject(sqlite, { subject_id: charId('c'), parent_subject_id: subjectId, name: '総務管理費', level: 'moku', cofog_status: 'unclassifiable', amount_yen: 123456, origin_id: 'o1' })
    const search = (await rpc('tools/call', { name: 'search_expenditure_subjects', arguments: { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } } })).result
    expect(search.isError).toBeUndefined()
    const text = JSON.parse(search.content[0].text)
    expect(text).toEqual(search.structuredContent)
    expect(text.subjects[0]).toMatchObject({ display_name: '総務費', amount_yen: 123456, origin_id: 'o1' })
    expect(text.origins).toContainEqual(expect.objectContaining({ title: '決算書', url: 'https://example.test/settlement.pdf', sha256: 'a'.repeat(64) }))
    const name = `jurisdictions/132039/expenditures/${testId('132039', 2024, 'settlement', '一般会計')}/subjects/${subjectId}`
    expect(text.subjects[0].name).toBe(name)
    const one = (await rpc('tools/call', { name: 'get_expenditure_subject', arguments: { name } })).result
    expect(one.isError).toBeUndefined()
    expect(JSON.parse(one.content[0].text)).toMatchObject({ name, display_name: '総務費', amount_yen: 123456, origin_id: 'o1' })
  })

  test('項の無い款も get_expenditure_subject の出力の型を通る（取り込みで項が無い款がある）', async () => {
    const subjectId = testId('leaf-kan')
    insertSubject(sqlite, { subject_id: subjectId, name: '消防費', level: 'kan', amount_yen: 100, origin_id: 'o1' })
    const one = (await rpc('tools/call', { name: 'get_expenditure_subject', arguments: { name: `jurisdictions/132039/expenditures/${testId('132039', 2024, 'settlement', '一般会計')}/subjects/${subjectId}` } })).result
    expect(one.isError).toBeUndefined()
    expect(JSON.parse(one.content[0].text)).toMatchObject({ level: 'kan', is_leaf: true })
  })

  test('tool の結果は text と structuredContent だけを持ち、_meta を付けない', async () => {
    insertSubject(sqlite, { subject_id: testId('n1'), name: '総務費', level: 'kan', amount_yen: 100 })
    const res = (await rpc('tools/call', { name: 'search_expenditure_subjects', arguments: { document_kind: 'settlement', fiscal_year: { min: 2024, max: 2024 } } })).result
    expect(res.structuredContent.subjects).toHaveLength(1)
    expect(res._meta).toBeUndefined()
  })
})
