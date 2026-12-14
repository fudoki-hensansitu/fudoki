import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { createApp } from './app'
import { gaPayload, sendApiCall } from './api-analytics'
import { callerKey, FreeTierCounter, jstDay, type CounterNamespace } from './free-tier'
import type { Db } from './shared/repository/db'
import { testDb } from './testing'

function fakeState() {
  const map = new Map<string, unknown>()
  const alarms: number[] = []
  let chain: Promise<unknown> = Promise.resolve()
  return {
    map,
    alarms,
    state: {
      storage: {
        get: async <T>(key: string) => map.get(key) as T | undefined,
        put: async (key: string, value: unknown) => void map.set(key, structuredClone(value)),
        setAlarm: async (at: number) => void alarms.push(at),
        deleteAll: async () => map.clear(),
      },
      blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> {
        const next = chain.then(fn, fn)
        chain = next.catch(() => undefined)
        return next
      },
    },
  }
}

const take = (counter: FreeTierCounter, limit: number) =>
  counter.fetch(new Request('https://free-tier.internal/take', { method: 'POST', body: JSON.stringify({ limit }) })).then((r) => r.json() as Promise<{ ok: boolean; used: number }>)

describe('数える単位と日', () => {
  test('日は日本時間の0時で替わる', () => {
    const before = Date.UTC(2026, 11, 8, 14, 59, 59)
    const after = Date.UTC(2026, 11, 8, 15, 0, 0)
    expect(jstDay(after).day).toBe(jstDay(before).day + 1)
    expect(jstDay(before).resetAt).toBe(after)
  })

  test('IPv6 は /64 を1つの呼び出し元にし、IPv4 はそのまま', () => {
    expect(callerKey('2001:db8:1:2:aaaa::1')).toBe(callerKey('2001:0db8:0001:0002:ffff:1:2:3'))
    expect(callerKey('2001:db8:1:2::1')).not.toBe(callerKey('2001:db8:1:3::1'))
    expect(callerKey('203.0.113.7')).toBe('203.0.113.7')
    expect(callerKey('')).toBe('unknown')
  })
})

describe('FreeTierCounter', () => {
  test('上限まで数え、超えた呼び出しは数えずに断る。日が替われば戻る', async () => {
    const s = fakeState()
    const clock = { t: Date.UTC(2026, 11, 8, 3, 0, 0) }
    const counter = new FreeTierCounter(s.state, undefined, () => clock.t)
    expect(await take(counter, 2)).toMatchObject({ ok: true, used: 1 })
    expect(await take(counter, 2)).toMatchObject({ ok: true, used: 2 })
    expect(await take(counter, 2)).toMatchObject({ ok: false, used: 2 })
    expect(await take(counter, 2)).toMatchObject({ ok: false, used: 2 })
    clock.t = jstDay(clock.t).resetAt
    expect(await take(counter, 2)).toMatchObject({ ok: true, used: 1 })
  })

  test('同時に来ても上限を超えて通さない', async () => {
    const s = fakeState()
    const counter = new FreeTierCounter(s.state)
    const results = await Promise.all(Array.from({ length: 10 }, () => take(counter, 3)))
    expect(results.filter((r) => r.ok)).toHaveLength(3)
  })

  test('日の替わりに alarm で記録を消す', async () => {
    const s = fakeState()
    const now = Date.UTC(2026, 11, 8, 3, 0, 0)
    const counter = new FreeTierCounter(s.state, undefined, () => now)
    await take(counter, 5)
    await take(counter, 5)
    expect(s.alarms).toEqual([jstDay(now).resetAt])
    await counter.alarm()
    expect(s.map.size).toBe(0)
  })
})

describe('API の無料枠', () => {
  let db: Db
  let state: ReturnType<typeof fakeState>
  let names: string[]
  const app = createApp()
  const namespace = (): CounterNamespace => {
    const counter = new FreeTierCounter(state.state)
    return { idFromName: (name) => (names.push(name), name), get: () => ({ fetch: (r) => counter.fetch(r) }) }
  }
  const limit = (n: number) => {
    state.map.set('count', { day: jstDay(Date.now()).day, count: n })
  }
  const IP = { 'CF-Connecting-IP': '203.0.113.7' }
  const rest = (env: object) => app.request('/v1/jurisdictions', { headers: IP }, env)
  const mcp = (body: unknown, env: object) =>
    app.request('/mcp', { method: 'POST', headers: { ...IP, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify(body) }, env)

  beforeEach(() => {
    ;({ db } = testDb())
    state = fakeState()
    names = []
  })

  test('枠の中では通し、残りの回数を header で返す', async () => {
    const res = await rest({ DB: db, FREE_TIER: namespace() })
    expect(res.status).toBe(200)
    expect(res.headers.get('RateLimit-Policy')).toBe('"free";q=200;w=86400')
    expect(res.headers.get('RateLimit')).toStartWith('"free";r=199;')
    expect(names).toEqual(['203.0.113.7'])
  })

  test('REST は枠を超えると 429 で、理由・戻る時刻・相談先を返す', async () => {
    limit(1000)
    const res = await rest({ DB: db, FREE_TIER: namespace() })
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    const body = (await res.json()) as { error: { code: string; message: string; free_tier: { reset_at: string }; more: { contact: string; guide: string } } }
    expect(body.error.code).toBe('RESOURCE_EXHAUSTED')
    expect(body.error.message).toContain('support@fudoki.dev')
    expect(new Date(body.error.free_tier.reset_at).getTime()).toBe(jstDay(Date.now()).resetAt)
    expect(body.error.more).toEqual({ contact: 'mailto:support@fudoki.dev', guide: 'https://docs.fudoki.dev/limits' })
  })

  test('MCP は tools/call だけを数え、超えたら AI が読める tool のエラーで返す', async () => {
    limit(1000)
    const list = await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, { DB: db, FREE_TIER: namespace() })
    expect(list.status).toBe(200)
    expect(names).toEqual([])
    const call = await mcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'list_jurisdictions', arguments: {} } }, { DB: db, FREE_TIER: namespace() })
    expect(call.status).toBe(200)
    const body = (await call.json()) as { id: number; result: { isError: boolean; content: { text: string }[] } }
    expect(body.id).toBe(7)
    expect(body.result.isError).toBe(true)
    expect(JSON.parse(body.result.content[0]!.text).error.code).toBe('RESOURCE_EXHAUSTED')
  })

  test('binding が無い・数えるのに失敗したときは通す', async () => {
    expect((await rest({ DB: db })).status).toBe(200)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const broken: CounterNamespace = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('', { status: 500 }) }) }
    expect((await rest({ DB: db, FREE_TIER: broken })).status).toBe(200)
    errors.mockRestore()
  })
})

describe('GA4 への記録', () => {
  const call = { surface: 'rest' as const, endpoint: '/v1/jurisdictions', status: 200, client: 'curl', exceeded: false, country: 'JP', caller: '203.0.113.7', day: 20_000 }

  test('IP を載せず、呼び出し元は鍵つきの hash にする', async () => {
    const payload = await gaPayload(call, 'secret')
    expect(JSON.stringify(payload)).not.toContain('203.0.113')
    expect(payload.client_id).toMatch(/^[0-9a-f]{32}$/)
    expect((await gaPayload(call, 'secret')).client_id).toBe(payload.client_id)
    expect((await gaPayload(call, 'other')).client_id).not.toBe(payload.client_id)
    expect(payload.user_location).toEqual({ country_id: 'JP' })
  })

  test('api secret と hash の鍵が揃い、別の値のときだけ送る', async () => {
    const sentUrls: string[] = []
    const fetcher = (async (url: string) => (sentUrls.push(url), new Response())) as unknown as typeof fetch
    await sendApiCall(call, {}, fetcher)
    await sendApiCall(call, { apiSecret: 'ga' }, fetcher)
    await sendApiCall(call, { callerKey: 'key' }, fetcher)
    await sendApiCall(call, { apiSecret: 'same', callerKey: 'same' }, fetcher)
    expect(sentUrls).toHaveLength(0)
    await sendApiCall(call, { apiSecret: 'ga', callerKey: 'key' }, fetcher)
    expect(sentUrls).toHaveLength(1)
    expect(sentUrls[0]).toContain('api_secret=ga')
    expect(sentUrls[0]).not.toContain('key')
  })

  test('hash の鍵は Google に送る api secret とは別の値を使う', async () => {
    let body = ''
    const fetcher = (async (_url: string, init: RequestInit) => ((body = String(init.body)), new Response())) as unknown as typeof fetch
    await sendApiCall(call, { apiSecret: 'ga', callerKey: 'key' }, fetcher)
    expect(JSON.parse(body).client_id).toBe((await gaPayload(call, 'key')).client_id)
    expect(JSON.parse(body).client_id).not.toBe((await gaPayload(call, 'ga')).client_id)
  })
})
