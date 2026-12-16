import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createApp } from './app'
import { FAILURES_PER_MINUTE } from './auth'
import type { Db } from './shared/repository/db'
import { callWebOp } from './web-ops'
import { authEnv, limiter, memoryCache, platformStub, TEST_API_KEY, TEST_SECRET, testAssemblyDb, testDb } from './testing'

const READ_ONLY = { user_id: 'user_other', organization_id: 'org_other', permissions: ['subsidy:read'] }

describe('REST の API キー', () => {
  let db: Db
  let touched: string[]
  let cache: ReturnType<typeof memoryCache>
  let platform: ReturnType<typeof platformStub>
  let env: Record<string, unknown>
  let app: ReturnType<typeof createApp>
  const IP = '203.0.113.7'
  const get = (path: string, headers: Record<string, string> = {}) => app.request(path, { headers: { 'CF-Connecting-IP': IP, ...headers } }, env)
  const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })

  beforeEach(() => {
    const t = testDb()
    touched = []
    db = { prepare: (sql) => (touched.push(sql), t.db.prepare(sql)), batch: (s) => t.db.batch(s) }
    cache = memoryCache()
    platform = platformStub({ sk_read_only: READ_ONLY })
    env = { ...authEnv(platform), DB: db }
    app = createApp({ cache: () => cache })
  })

  test('キーが無ければ platform も D1 も読まずに 401', async () => {
    const res = await get('/v1/jurisdictions')
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toBe('Bearer')
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED')
    expect((await get('/v1/jurisdictions', { Authorization: 'Basic abc' })).status).toBe(401)
    expect(platform.calls).toEqual([])
    expect(touched).toEqual([])
  })

  test('query に資格情報を付けたら、キーが正しくても 400 で platform に聞かない', async () => {
    for (const name of ['api_key', 'key', 'token', 'access_token']) {
      const res = await get(`/v1/jurisdictions?${name}=${TEST_API_KEY}`, bearer(TEST_API_KEY))
      expect(res.status).toBe(400)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('INVALID_ARGUMENT')
    }
    expect(platform.calls).toEqual([])
  })

  test('platform が知らないキーは 401 invalid_token、fudoki:read の無いキーは 403', async () => {
    const invalid = await get('/v1/jurisdictions', bearer('sk_unknown'))
    expect(invalid.status).toBe(401)
    expect(invalid.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"')
    const denied = await get('/v1/jurisdictions', bearer('sk_read_only'))
    expect(denied.status).toBe(403)
    expect(((await denied.json()) as { error: { code: string } }).error.code).toBe('PERMISSION_DENIED')
    expect(touched).toEqual([])
  })

  test('正しいキーは通し、platform には決めた形で聞く', async () => {
    let seen: Request | undefined
    env.PLATFORM = { fetch: async (r: Request) => ((seen = r.clone()), platform.fetch(r)) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    expect(seen!.method).toBe('POST')
    expect(seen!.url).toBe('https://platform/internal/api-keys/verify')
    expect(seen!.headers.get('x-internal-secret')).toBe(TEST_SECRET)
    expect(await seen!.json()).toEqual({ key: TEST_API_KEY })
  })

  test('確かめた結果はキーの hash を鍵に置き、5分のあいだ platform を呼ばない', async () => {
    for (let i = 0; i < 3; i++) expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    for (let i = 0; i < 2; i++) expect((await get('/v1/jurisdictions', bearer('sk_unknown'))).status).toBe(401)
    expect(platform.calls).toEqual([TEST_API_KEY, 'sk_unknown'])
    const keys = [...cache.store.keys()]
    expect(keys.some((k) => k.includes(TEST_API_KEY) || k.includes('sk_unknown'))).toBe(false)
    expect(keys.every((k) => /\/api-key\/[0-9a-f]{64}$/.test(k))).toBe(true)
  })

  test('platform に繋がらない・secret が違うときは 503 で、結果を置かない', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    env.PLATFORM = { fetch: async () => Promise.reject(new Error('down')) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    env.PLATFORM_INTERNAL_SECRET = 'wrong'
    env.PLATFORM = platform
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    env.PLATFORM = { fetch: async () => Response.json({ user_id: 1 }) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    errors.mockRestore()
    expect(cache.store.size).toBe(0)
  })

  test('確かめるのに失敗し続けた IP は 429 にし、60秒は確かめていないキーを platform を呼ばず止める。確かめ済みの正しいキーは通す', async () => {
    env.API_KEY_FAILURES = limiter(FAILURES_PER_MINUTE)
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    for (let i = 0; i < FAILURES_PER_MINUTE; i++) expect((await get('/v1/jurisdictions', bearer(`sk_bad_${i}`))).status).toBe(401)
    const blocked = await get('/v1/jurisdictions', bearer('sk_bad_x'))
    expect(blocked.status).toBe(429)
    expect(blocked.headers.get('Retry-After')).toBe('60')
    const before = platform.calls.length
    expect((await get('/v1/jurisdictions', bearer('sk_unseen'))).status).toBe(429)
    expect(platform.calls.length).toBe(before)
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    expect(platform.calls.length).toBe(before)
    expect((await app.request('/v1/jurisdictions', { headers: { 'CF-Connecting-IP': '198.51.100.1', ...bearer(TEST_API_KEY) } }, env)).status).toBe(200)
  })

  test('IPv6 は /64 ごとに失敗を数え、同じ /64 の別の送信元も止める', async () => {
    env.API_KEY_FAILURES = limiter(FAILURES_PER_MINUTE)
    const from = (ip: string, key: string) => app.request('/v1/jurisdictions', { headers: { 'CF-Connecting-IP': ip, ...bearer(key) } }, env)
    for (let i = 0; i < FAILURES_PER_MINUTE; i++) expect((await from(`2001:db8:1:2::${i + 1}`, `sk_bad_${i}`)).status).toBe(401)
    expect((await from('2001:db8:1:2:ffff::9', 'sk_bad_x')).status).toBe(429)
    expect((await from('2001:db8:1:3::1', TEST_API_KEY)).status).toBe(200)
  })

  test('利用者ごとに1分 60 回まで。超えたら RateLimit の header つきで 429', async () => {
    env.API_CALLER_LIMIT = limiter(60)
    for (let i = 0; i < 60; i++) expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    const res = await get('/v1/jurisdictions', bearer(TEST_API_KEY))
    expect(res.status).toBe(429)
    expect(res.headers.get('RateLimit-Policy')).toBe('"burst";q=60;w=60')
    expect(res.headers.get('RateLimit')).toBe('"burst";r=0;t=60')
    expect(res.headers.get('Retry-After')).toBe('60')
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('RESOURCE_EXHAUSTED')
  })

  test('キーを求めるのは /v1/ の下だけで、MCP と /health と web の内部の口はキーなしで読める', async () => {
    expect((await get('/health')).status).toBe(200)
    const mcp = await app.request(
      '/mcp',
      { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) },
      env
    )
    expect(mcp.status).toBe(200)
    const web = await callWebOp({ DB: testDb().db, ASSEMBLY_DB: testAssemblyDb().db }, 'list_jurisdictions', {})
    expect(web.ok).toBe(true)
    expect(platform.calls).toEqual([])
  })
})
