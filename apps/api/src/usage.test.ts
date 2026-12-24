import { beforeEach, describe, expect, jest, spyOn, test } from 'bun:test'
import { gaPayload } from './api-analytics'
import { createApp } from './app'
import { MAX_KEY_LENGTH } from './auth'
import type { Db } from './shared/repository/db'
import { platformStub, TEST_API_KEY, TEST_RESET_AT, TEST_ORGANIZATION_ID, testAssemblyDb, testDb } from './testing'
import { PLATFORM_TIMEOUT_MS, type UsageRpc } from './usage'
import { callWebOp } from './web-ops'

type ErrorResponse = { error: { code: number; message: string; status: string; details: Record<string, unknown>[] } }

describe('REST の API キーと無料枠', () => {
  const app = createApp()
  let db: Db
  let touched: string[]
  let platform: ReturnType<typeof platformStub>
  let pending: Promise<unknown>[]
  const executionCtx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {}, props: {} }
  const bearer = (key = TEST_API_KEY) => ({ Authorization: `Bearer ${key}` })
  const send = async (path: string, init: RequestInit = { headers: bearer() }, env: object = {}) => {
    const res = await app.request(path, init, { DB: db, PLATFORM: platform, ...env }, executionCtx as never)
    await Promise.all(pending.splice(0))
    return res
  }
  const statusOf = async (res: Response) => ((await res.json()) as ErrorResponse).error.status
  const post = (body: string, headers: Record<string, string> = { 'Content-Type': 'application/json' }) => ({ method: 'POST', headers: { ...bearer(), ...headers }, body })
  const searched = () => touched.filter((sql) => !sql.includes('FROM control'))

  beforeEach(() => {
    const t = testDb()
    touched = []
    db = { prepare: (sql) => (touched.push(sql), t.db.prepare(sql)), batch: (s) => t.db.batch(s) }
    platform = platformStub()
    pending = []
  })

  test('キーが無い・長すぎる・query に付いているときは、platform も D1 も読まずに断る', async () => {
    const missing = await send('/v1/jurisdictions', {})
    expect(missing.status).toBe(401)
    expect(missing.headers.get('WWW-Authenticate')).toBe('Bearer')
    expect(await statusOf(missing)).toBe('UNAUTHENTICATED')
    expect((await send('/v1/jurisdictions', { headers: { Authorization: 'Basic abc' } })).status).toBe(401)
    expect((await send('/v1/jurisdictions', { headers: bearer('k'.repeat(MAX_KEY_LENGTH + 1)) })).status).toBe(401)
    for (const name of ['api_key', 'key', 'token', 'access_token']) {
      const res = await send(`/v1/jurisdictions?${name}=${TEST_API_KEY}`)
      expect(res.status).toBe(400)
      expect(await statusOf(res)).toBe('INVALID_ARGUMENT')
    }
    expect(platform.keys).toEqual([])
    expect(touched).toEqual([])
  })

  test('無効なキーは 401 で、検索しない', async () => {
    const res = await send('/v1/jurisdictions', { headers: bearer('sk_unknown') })
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"')
    expect(searched()).toEqual([])
    expect(platform.refunds).toEqual([])
  })

  test('通すときは platform に毎回1度だけ聞き、残りを header で返す', async () => {
    for (const left of [999, 998]) {
      const res = await send('/v1/jurisdictions')
      expect(res.status).toBe(200)
      expect(res.headers.get('RateLimit-Policy')).toBe(`"free";q=1000;w=${31 * 86400}`)
      expect(res.headers.get('RateLimit')).toStartWith(`"free";r=${left};t=`)
    }
    expect(platform.keys).toEqual([TEST_API_KEY, TEST_API_KEY])
    expect(platform.refunds).toEqual([])
  })

  test('使い切ると 429 で、理由・戻る時刻・相談先を返し、検索も取り消しもしない', async () => {
    platform = platformStub({ used: 1000 })
    const res = await send('/v1/jurisdictions')
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(res.headers.get('RateLimit')).toStartWith('"free";r=0;')
    const { error } = (await res.json()) as ErrorResponse
    expect(error).toMatchObject({ code: 429, status: 'RESOURCE_EXHAUSTED' })
    expect(error.details[0]).toEqual({
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'FREE_TIER_EXCEEDED',
      domain: 'api.fudoki.dev',
      metadata: { limit: '1000', used: '1000', window: 'month', time_zone: 'Asia/Tokyo', reset_time: TEST_RESET_AT },
    })
    expect(searched()).toEqual([])
    expect(platform.refunds).toEqual([])
  })

  test('2xx でない応答は、数えた日の1回分を取り消し、残りを減らさない', async () => {
    for (const path of ['/v1/jurisdictions/999999', '/v1/jurisdictions?prefecture_code=x', '/v1/no-such-path']) {
      const res = await send(path)
      expect(res.status, path).toBeGreaterThanOrEqual(400)
      expect(res.headers.get('RateLimit')).toStartWith('"free";r=1000;')
    }
    expect(platform.refunds).toEqual(Array(3).fill({ organizationId: TEST_ORGANIZATION_ID, day: '2026-12-24', surface: 'rest' }))
    expect(platform.used()).toBe(0)
  })

  test('検索が落ちて 500 になっても取り消し、取り消しに失敗しても応答は変えず、送り直さない', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const healthy = db
    db = { ...healthy, prepare: (sql) => (sql.includes('FROM control') ? healthy.prepare(sql) : (() => { throw new Error('D1 down') })()) }
    let refunds = 0
    const broken: UsageRpc = { countCall: platform.countCall, refundCall: async () => (refunds++, Promise.reject(new Error('down'))) }
    expect((await send('/v1/jurisdictions', undefined, { PLATFORM: broken })).status).toBe(500)
    expect(refunds).toBe(1)
    errors.mockRestore()
  })

  test('停止中と、形の壊れた body は、数える前に断る', async () => {
    const search = '/v1/jurisdictions/-/expenditures/-/subjects:search'
    expect((await send(search, post('{'))).status).toBe(400)
    expect((await send(search, post('{}', { 'Content-Type': 'text/plain' }))).status).toBe(415)
    expect((await send(search, post(' '.repeat(17 * 1024)))).status).toBe(413)
    const stopped = testDb()
    stopped.sqlite.exec(`UPDATE control SET value = 'off' WHERE key = 'serving'`)
    expect((await send('/v1/jurisdictions', undefined, { DB: stopped.db })).status).toBe(503)
    expect(platform.keys).toEqual([])
  })

  describe('platform に確かめられないときは 503 で止め、検索しない', () => {
    const call = { organizationId: 'u', day: '2026-12-24', surface: 'rest' }
    const quota = { limit: 1000, used: 1, resetTime: TEST_RESET_AT }
    const ok = { code: 'OK', call, quota }
    const answers: [string, UsageRpc | undefined][] = [
      ['binding が無い', undefined],
      ['例外', { countCall: () => Promise.reject(new Error('down')), refundCall: async () => {} }],
      ...(
        [
          ['UNAVAILABLE', { code: 'UNAVAILABLE' }],
          ['空の答え', undefined],
          ['知らない code', { code: 'ALLOWED' }],
          ['組織 ID が無い OK', { ...ok, call: { ...call, organizationId: undefined } }],
          ['数えていない OK', { ...ok, quota: { ...quota, used: 0 } }],
          ['日付の形が違う resetTime', { ...ok, quota: { ...quota, resetTime: '2027-01-01' } }],
          ['ありえない月の resetTime', { ...ok, quota: { ...quota, resetTime: '2027-13-01T00:00:00+09:00' } }],
        ] as [string, unknown][]
      ).map(([name, answer]): [string, UsageRpc] => [name, { countCall: async () => answer, refundCall: async () => {} }]),
    ]
    test.each(answers)('%s', async (_name, rpc) => {
      const errors = spyOn(console, 'error').mockImplementation(() => {})
      const res = await send('/v1/jurisdictions', undefined, { PLATFORM: rpc })
      errors.mockRestore()
      expect(res.status).toBe(503)
      expect(res.headers.get('Retry-After')).toBe('30')
      expect(await statusOf(res)).toBe('UNAVAILABLE')
      expect(searched()).toEqual([])
    })

    test('5秒応えない', async () => {
      const errors = spyOn(console, 'error').mockImplementation(() => {})
      jest.useFakeTimers()
      const asked = Promise.withResolvers<void>()
      const response = send('/v1/jurisdictions', undefined, { PLATFORM: { countCall: () => (asked.resolve(), new Promise(() => {})), refundCall: async () => {} } })
      await asked.promise
      jest.advanceTimersByTime(PLATFORM_TIMEOUT_MS)
      expect((await response).status).toBe(503)
      jest.useRealTimers()
      errors.mockRestore()
      expect(searched()).toEqual([])
    })
  })

  test('/v1/ の外（/health・/openapi.json・/・MCP・web の内部の口）は platform に聞かない', async () => {
    for (const path of ['/health', '/openapi.json', '/']) expect((await send(path, {})).status, path).toBe(200)
    const mcp = await send('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    })
    expect(mcp.status).toBe(200)
    expect((await callWebOp({ DB: testDb().db, ASSEMBLY_DB: testAssemblyDb().db }, 'list_jurisdictions', {})).ok).toBe(true)
    expect(platform.keys).toEqual([])
  })

  test('GA4 には組織 ID を鍵つきの hash にして送る', async () => {
    const bodies: string[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation((async (_url: string, init: RequestInit) => (bodies.push(String(init.body)), new Response())) as never)
    const keys = { GA_API_SECRET: 'ga', API_CALLER_KEY: 'key' }
    await send('/v1/jurisdictions', undefined, keys)
    await send('/v1/no-such-path', undefined, keys)
    platform = platformStub({ used: 1000 })
    await send('/v1/jurisdictions', undefined, keys)
    fetcher.mockRestore()
    const clientId = async (caller: string) => (await gaPayload({ surface: 'rest', endpoint: '', status: 200, client: '', exceeded: false, caller, day: 0 }, 'key')).client_id
    const [served, missing, exceeded] = bodies.map((b) => JSON.parse(b))
    expect(served.client_id).toBe(await clientId(TEST_ORGANIZATION_ID))
    expect(served.events[0].params).toMatchObject({ endpoint: '/v1/jurisdictions', free_tier_exceeded: 'no' })
    expect(missing.events[0].params).toMatchObject({ endpoint: 'unmatched', http_status: 404 })
    expect(exceeded.client_id).toBe(served.client_id)
    expect(exceeded.events[0].params).toMatchObject({ http_status: 429, free_tier_exceeded: 'yes' })
    expect(bodies.join()).not.toContain(TEST_ORGANIZATION_ID)
  })
})
