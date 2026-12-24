import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createApp } from './app'
import type { Db } from './shared/repository/db'
import { callWebOp } from './web-ops'
import { authEnv, memoryCache, platformStub, TEST_API_KEY, testAssemblyDb, testDb } from './testing'

const OTHER_SERVICE = { userId: 'user_other', organizationId: 'org_other' }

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
    platform = platformStub({ sk_other_service: OTHER_SERVICE })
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

  test('platform が知らないキーは 401 invalid_token、platform が有効と答えたキーは権限を問わず通す', async () => {
    const invalid = await get('/v1/jurisdictions', bearer('sk_unknown'))
    expect(invalid.status).toBe(401)
    expect(invalid.headers.get('WWW-Authenticate')).toBe('Bearer error="invalid_token"')
    expect(touched).toEqual([])
    expect((await get('/v1/jurisdictions', bearer('sk_other_service'))).status).toBe(200)
  })

  test('正しいキーは通し、platform には RPC でキーだけを渡す', async () => {
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    expect(platform.calls).toEqual([TEST_API_KEY])
  })

  test('確かめた結果はキーの hash を鍵に置き、5分のあいだ platform を呼ばない', async () => {
    for (let i = 0; i < 3; i++) expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
    for (let i = 0; i < 2; i++) expect((await get('/v1/jurisdictions', bearer('sk_unknown'))).status).toBe(401)
    expect(platform.calls).toEqual([TEST_API_KEY, 'sk_unknown'])
    const keys = [...cache.store.keys()]
    expect(keys.some((k) => k.includes(TEST_API_KEY) || k.includes('sk_unknown'))).toBe(false)
    expect(keys.every((k) => /\/api-key\/[0-9a-f]{64}$/.test(k))).toBe(true)
  })

  test('platform に繋がらない・確かめられない・答えが読めないときは 503 で、結果を置かない', async () => {
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    env.PLATFORM = { verify: async () => Promise.reject(new Error('down')) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    env.PLATFORM = { verify: async () => ({ kind: 'unavailable' }) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    env.PLATFORM = { verify: async () => ({ kind: 'ok', userId: 1 }) }
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    env.PLATFORM = undefined
    expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(503)
    errors.mockRestore()
    expect(cache.store.size).toBe(0)
  })

  test('無料枠のほかに回数の制限は無く、間違ったキーが続いた IP からも、確かめていない正しいキーが通る', async () => {
    for (let i = 0; i < 100; i++) expect((await get('/v1/jurisdictions', bearer(`sk_bad_${i}`))).status).toBe(401)
    for (let i = 0; i < 100; i++) expect((await get('/v1/jurisdictions', bearer(TEST_API_KEY))).status).toBe(200)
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
