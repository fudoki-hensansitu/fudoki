import { beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'
import { createApp } from './app'
import { MAX_ACCESS_TOKEN_LENGTH } from './mcp-auth'
import type { Db } from './shared/repository/db'
import { platformStub, TEST_ACCESS_TOKEN, TEST_API_KEY, TEST_FREE, TEST_MCP_ENV, TEST_ORGANIZATION_ID, TEST_RESET_AT, testDb } from './testing'
import { PLATFORM_TIMEOUT_MS } from './usage'

const app = createApp()
const RESOURCE_METADATA = 'Bearer resource_metadata="https://api.fudoki.dev/.well-known/oauth-protected-resource/mcp"'
const INVALID = `${RESOURCE_METADATA}, error="invalid_token", error_description="The access token is missing, invalid or expired"`
const MODERN = '2026-07-28'

let db: Db
let touched: string[]
let platform: ReturnType<typeof platformStub>
let pending: Promise<unknown>[]
const executionCtx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {}, props: {} }
const searched = () => touched.filter((sql) => !sql.includes('FROM control'))
const settle = async () => {
  while (pending.length > 0) await Promise.all(pending.splice(0))
}

const send = (init: RequestInit, env: object = {}, path = '/mcp') => app.request(path, init, { DB: db, PLATFORM: platform, ...TEST_MCP_ENV, ...env }, executionCtx as never)

type Version = '2025-06-18' | typeof MODERN
function rpc(method: string, params: Record<string, unknown> = {}, { token = TEST_ACCESS_TOKEN, version = '2025-06-18' }: { token?: string | null; version?: Version } = {}): RequestInit {
  const modern = version === MODERN
  const headers = new Headers({ 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': version })
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (modern) headers.set('Mcp-Method', method)
  if (modern && typeof params.name === 'string') headers.set('Mcp-Name', params.name)
  const _meta = { 'io.modelcontextprotocol/protocolVersion': MODERN, 'io.modelcontextprotocol/clientCapabilities': {} }
  return { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 7, method, params: modern ? { ...params, _meta } : params }) }
}
const toolCall = (name: string, args: object = {}, options?: Parameters<typeof rpc>[2]) => rpc('tools/call', { name, arguments: args }, options)

const read = async (res: Response) => {
  const text = await res.text()
  await settle()
  return JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text)
}
const quietly = async <T>(run: () => Promise<T>): Promise<T> => {
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  try {
    return await run()
  } finally {
    errors.mockRestore()
  }
}

beforeEach(() => {
  const t = testDb()
  touched = []
  db = { prepare: (sql) => (touched.push(sql), t.db.prepare(sql)), batch: (s) => t.db.batch(s) }
  platform = platformStub()
  pending = []
})

describe('ログイン先の案内', () => {
  test('token も kill switch も要らずに、宛先と発行元を返す', async () => {
    const stopped = testDb()
    stopped.sqlite.exec(`UPDATE control SET value = 'off' WHERE key = 'serving'`)
    for (const path of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
      const res = await send({}, { DB: stopped.db }, path)
      expect(res.status, path).toBe(200)
      expect(await res.json()).toEqual({
        resource: 'https://api.fudoki.dev/mcp',
        authorization_servers: ['https://example.authkit.app'],
        bearer_methods_supported: ['header'],
        scopes_supported: ['offline_access'],
      })
    }
  })
})

describe('MCP の入口', () => {
  test('token が無ければ、method を問わず 401 とログイン先の案内を返し、platform に聞かない', async () => {
    const requests: RequestInit[] = [{}, { method: 'DELETE' }, { method: 'POST', body: '{' }, rpc('initialize', {}, { token: null }), toolCall('list_jurisdictions', {}, { token: null })]
    for (const init of requests) {
      const res = await send(init)
      expect(res.status, init.method).toBe(401)
      expect(res.headers.get('WWW-Authenticate')).toBe(RESOURCE_METADATA)
    }
    expect(platform.verified).toEqual([])
    expect(platform.counts).toEqual([])
  })

  test('無効な token・長すぎる token・API キーは 401 で、error を付ける', async () => {
    for (const token of ['unknown', 'k'.repeat(MAX_ACCESS_TOKEN_LENGTH + 1), TEST_API_KEY]) {
      const res = await send(rpc('tools/list', {}, { token }))
      expect(res.status).toBe(401)
      expect(res.headers.get('WWW-Authenticate')).toBe(INVALID)
      expect(await res.json()).toMatchObject({ jsonrpc: '2.0', id: 7, error: { code: -32000 } })
    }
    expect(platform.counts).toEqual([])
  })

  test('tools/call の 401 は、本文を tool の結果にして案内を入れる（ChatGPT は本文を読む）', async () => {
    for (const token of [null, 'unknown']) {
      const { id, result } = await (await send(toolCall('list_jurisdictions', {}, { token }))).json()
      expect(id).toBe(7)
      expect(result).toMatchObject({ isError: true, _meta: { 'mcp/www_authenticate': [INVALID] } })
    }
    expect(searched()).toEqual([])
  })

  test('query に付けた token は 400', async () => {
    for (const name of ['token', 'access_token']) expect((await send(rpc('tools/list'), {}, `/mcp?${name}=${TEST_ACCESS_TOKEN}`)).status).toBe(400)
    expect(platform.verified).toEqual([])
  })

  const down = () => Promise.reject(new Error('down'))
  test.each<[string, () => object]>([
    ['binding が無い', () => ({ PLATFORM: undefined })],
    ['platform が落ちている', () => ({ PLATFORM: { ...platform, verifyAccessToken: down } })],
    ['UNAVAILABLE', () => ({ PLATFORM: { ...platform, verifyAccessToken: async () => ({ code: 'UNAVAILABLE' }) } })],
    ['組織 ID が無い OK', () => ({ PLATFORM: { ...platform, verifyAccessToken: async () => ({ code: 'OK' }) } })],
    ['発行元の設定が無い', () => ({ MCP_AUTHORIZATION_SERVER: undefined })],
    ['宛先の設定が無い', () => ({ MCP_RESOURCE: undefined })],
  ])('確かめられないときは 401 ではなく 503: %s', async (_name, env) => {
    const res = await quietly(async () => send(toolCall('list_jurisdictions'), env()))
    expect(res.status).toBe(503)
    expect(res.headers.get('Retry-After')).toBe('30')
    expect(res.headers.get('WWW-Authenticate')).toBeNull()
    expect(searched()).toEqual([])
  })

  test('5秒応えなければ 503', async () => {
    const res = await quietly(async () => {
      jest.useFakeTimers()
      const asked = Promise.withResolvers<void>()
      const response = send(rpc('tools/list'), { PLATFORM: { ...platform, verifyAccessToken: () => (asked.resolve(), new Promise(() => {})) } })
      await asked.promise
      jest.advanceTimersByTime(PLATFORM_TIMEOUT_MS)
      const answered = await response
      jest.useRealTimers()
      return answered
    })
    expect(res.status).toBe(503)
  })
})

describe.each<Version>(['2025-06-18', MODERN])('MCP の数え方（%s）', (version) => {
  const call = async (name: string, args: object = {}, env: object = {}) => {
    const res = await send(toolCall(name, args, { version }), env)
    return { res, result: (await read(res)).result }
  }

  test('成功した tool の呼び出しを1回だけ数え、取り消さない', async () => {
    const { res, result } = await call('list_jurisdictions')
    expect(result.isError).toBeUndefined()
    expect(platform.counts).toEqual([{ accessToken: TEST_ACCESS_TOKEN, surface: 'mcp', priceClass: 'standard' }])
    expect(platform.refunds).toEqual([])
    expect(platform.remainingMicros()).toBe(99_900_000)
    expect(res.headers.get('Fudoki-Remaining-Yen')).toBeNull()
  })

  test('tool の一覧・入力の誤り・無い tool は数えない', async () => {
    expect((await read(await send(rpc('tools/list', {}, { version })))).result.tools.length).toBeGreaterThan(0)
    expect((await call('get_jurisdiction', { name: 'x' })).result.isError).toBe(true)
    expect((await quietly(() => call('no_such_tool'))).result).toBeUndefined()
    expect(platform.verified).toHaveLength(3)
    expect(platform.counts).toEqual([])
  })

  test('見つからない・検索が落ちたときは、引いた分をそのまま取り消す', async () => {
    const missing = await call('get_jurisdiction', { name: 'jurisdictions/999999' })
    expect(JSON.parse(missing.result.content[0].text).error.status).toBe('NOT_FOUND')
    const healthy = db
    const broken: Db = { ...healthy, prepare: (sql) => (sql.includes('FROM control') ? healthy.prepare(sql) : (() => { throw new Error('D1 down') })()) }
    const failed = await quietly(() => call('list_jurisdictions', {}, { DB: broken }))
    expect(JSON.parse(failed.result.content[0].text).error.status).toBe('INTERNAL')
    expect(platform.refunds).toEqual(Array(2).fill({ organizationId: TEST_ORGANIZATION_ID, day: '2026-12-24', surface: 'mcp', taken: [{ source: TEST_FREE, amountMicros: 100_000 }] }))
    expect(platform.remainingMicros()).toBe(100_000_000)
  })

  test('残高が足りなければ検索せず、残高・値段・戻る日時と連絡先を tool の結果で返す', async () => {
    platform = platformStub({ credits: {} })
    const { res, result } = await call('list_jurisdictions')
    expect(res.status).toBe(200)
    expect(result.isError).toBe(true)
    const { error } = JSON.parse(result.content[0].text)
    expect(error).toMatchObject({ code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ reason: 'INSUFFICIENT_BALANCE', metadata: { remaining_yen: '0', price_yen: '0.1', free_reset_time: TEST_RESET_AT } }, {}, {}] })
    expect(error.message).toContain('support@fudoki.dev')
    expect(searched()).toEqual([])
    expect(platform.refunds).toEqual([])
  })

  test('数えるときに確かめられない・token が無効になったら、検索せず tool の結果で返す', async () => {
    const down = await quietly(() => call('list_jurisdictions', {}, { PLATFORM: { ...platform, countCall: () => Promise.reject(new Error('down')) } }))
    expect(JSON.parse(down.result.content[0].text).error).toMatchObject({ code: 503, status: 'UNAVAILABLE' })
    const expired = await call('list_jurisdictions', {}, { PLATFORM: { ...platform, countCall: async () => ({ code: 'UNAUTHENTICATED' }) } })
    expect(expired.result).toMatchObject({ isError: true, _meta: { 'mcp/www_authenticate': [INVALID] } })
    expect(searched()).toEqual([])
    expect(platform.refunds).toEqual([])
  })

  test('GA4 には1つの要求につき1回だけ、残高が足りなかったかどうかを送る', async () => {
    const events: { client_id: string; events: { params: object }[] }[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation((async (_url: string, init: RequestInit) => (events.push(JSON.parse(String(init.body))), new Response())) as never)
    const keys = { GA_API_SECRET: 'ga', API_CALLER_KEY: 'key' }
    await call('list_jurisdictions', {}, keys)
    await call('get_jurisdiction', { name: 'x' }, keys)
    platform = platformStub({ credits: {} })
    await call('list_jurisdictions', {}, keys)
    await read(await send(rpc('tools/list', {}, { version }), keys))
    const dropped = await send(toolCall('list_jurisdictions', {}, { version }), keys)
    await dropped.body?.cancel()
    await settle()
    fetcher.mockRestore()
    expect(events.map((e) => e.events[0]!.params)).toMatchObject([
      { surface: 'mcp', endpoint: 'list_jurisdictions', http_status: 200, free_tier_exceeded: 'no' },
      { endpoint: 'get_jurisdiction', free_tier_exceeded: 'no' },
      { endpoint: 'list_jurisdictions', free_tier_exceeded: 'yes' },
      { endpoint: 'tools/list', free_tier_exceeded: 'no' },
      { endpoint: 'list_jurisdictions' },
    ])
    expect(new Set(events.map((e) => e.client_id)).size).toBe(1)
    expect(JSON.stringify(events)).not.toContain(TEST_ORGANIZATION_ID)
  })
})
