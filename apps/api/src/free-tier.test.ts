import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { gaPayload, sendApiCall } from './api-analytics'
import { FreeTierCounter, HOLD_MS, jstDay, LEDGER_RETRY_MS, type CounterNamespace } from './free-tier'
import { callerKey } from './shared/http'
import type { Db } from './shared/repository/db'
import { authedApp, charId, TEST_USER_ID, testDb } from './testing'

function fakeState() {
  const map = new Map<string, unknown>()
  const alarms: number[] = []
  let alarm: number | null = null
  let chain: Promise<unknown> = Promise.resolve()
  return {
    map,
    alarms,
    state: {
      storage: {
        get: async <T>(key: string) => map.get(key) as T | undefined,
        put: async (key: string, value: unknown) => void map.set(key, structuredClone(value)),
        list: async <T>({ prefix }: { prefix: string }) => new Map([...map].filter(([k]) => k.startsWith(prefix))) as Map<string, T>,
        delete: async (keys: string[]) => keys.filter((k) => map.delete(k)).length,
        getAlarm: async () => alarm,
        setAlarm: async (at: number) => void alarms.push((alarm = at)),
        deleteAll: async () => map.clear(),
      },
      blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T> {
        const next = chain.then(fn, fn)
        chain = next.catch(() => undefined)
        return next
      },
    },
    fire() {
      alarm = null
    },
  }
}

const post = (counter: FreeTierCounter, path: string, body: unknown) =>
  counter.fetch(new Request(`https://free-tier.internal/${path}`, { method: 'POST', body: JSON.stringify(body) })).then((r) => r.json() as Promise<{ ok: boolean; used: number; hold?: string }>)
const reserve = (counter: FreeTierCounter, limit: number) => post(counter, 'reserve', { limit })
const release = (counter: FreeTierCounter, hold: string | undefined) => post(counter, 'release', { hold })
const check = async (counter: FreeTierCounter, limit: number) => {
  const take = await reserve(counter, limit)
  if (take.hold) await release(counter, take.hold)
  return take
}
const USER_LEDGER = { user_id: 'user_a', surface: 'rest' }
const commit = (counter: FreeTierCounter, ledger: unknown = USER_LEDGER, hold?: string) => post(counter, 'commit', { ledger, hold })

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
  test('reserve は枠を押さえ、commit で数え、release で返す。上限に達したら断り、日が替われば戻る', async () => {
    const s = fakeState()
    const clock = { t: Date.UTC(2026, 11, 8, 3, 0, 0) }
    const counter = new FreeTierCounter(s.state, {}, () => clock.t)
    const first = await reserve(counter, 2)
    expect(first).toMatchObject({ ok: true, used: 0 })
    const second = await reserve(counter, 2)
    expect(second).toMatchObject({ ok: true, used: 1 })
    expect(await reserve(counter, 2)).toMatchObject({ ok: false, used: 2 })
    await release(counter, second.hold)
    const third = await reserve(counter, 2)
    expect(third).toMatchObject({ ok: true, used: 1 })
    await commit(counter, USER_LEDGER, first.hold)
    await commit(counter, USER_LEDGER, third.hold)
    expect(await reserve(counter, 2)).toMatchObject({ ok: false, used: 2 })
    clock.t = jstDay(clock.t).resetAt
    expect(await check(counter, 2)).toMatchObject({ ok: true, used: 0 })
  })

  test('同時の reserve は残りの回数までしか通さない', async () => {
    const s = fakeState()
    const counter = new FreeTierCounter(s.state)
    for (let i = 0; i < 195; i++) await commit(counter)
    const takes = await Promise.all(Array.from({ length: 60 }, () => reserve(counter, 200)))
    expect(takes.filter((t) => t.ok)).toHaveLength(5)
    await Promise.all(takes.filter((t) => t.ok).map((t) => commit(counter, USER_LEDGER, t.hold)))
    expect(await reserve(counter, 200)).toMatchObject({ ok: false, used: 200 })
  })

  test('commit も release も来ない押さえは時間が経てば返る', async () => {
    const s = fakeState()
    const clock = { t: Date.UTC(2026, 11, 8, 3, 0, 0) }
    const counter = new FreeTierCounter(s.state, {}, () => clock.t)
    expect(await reserve(counter, 1)).toMatchObject({ ok: true })
    expect(await reserve(counter, 1)).toMatchObject({ ok: false })
    clock.t += HOLD_MS
    expect(await reserve(counter, 1)).toMatchObject({ ok: true, used: 0 })
  })

  test('同時の commit を取りこぼさない', async () => {
    const s = fakeState()
    const counter = new FreeTierCounter(s.state)
    await Promise.all(Array.from({ length: 10 }, () => commit(counter)))
    expect(await check(counter, 100)).toMatchObject({ used: 10 })
  })

  test('台帳の宛先が不正な commit は数えない', async () => {
    const s = fakeState()
    const counter = new FreeTierCounter(s.state)
    const res = await counter.fetch(new Request('https://free-tier.internal/commit', { method: 'POST', body: JSON.stringify({ ledger: { user_id: '', surface: 'rest' } }) }))
    expect(res.status).toBe(400)
    expect(s.map.size).toBe(0)
  })
})

describe('請求の台帳', () => {
  let db: Db
  let sqlite: Database
  const day = Date.UTC(2026, 11, 8, 3, 0, 0)
  const rows = () => sqlite.query('SELECT user_id, day, surface, calls FROM api_usage_daily ORDER BY day, surface').all()

  beforeEach(() => {
    ;({ db, sqlite } = testDb())
  })

  test('日が替わると前の日の回数を D1 に1行で書き、書けてから消す', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    await commit(counter)
    await commit(counter)
    await commit(counter)
    expect(s.alarms).toEqual([jstDay(day).resetAt])
    clock.t = jstDay(day).resetAt
    s.fire()
    await counter.alarm()
    expect(rows()).toEqual([{ user_id: 'user_a', day: '2026-12-08', surface: 'rest', calls: 3 }])
    expect(s.map.size).toBe(0)
  })

  test('同じ利用者の REST と MCP は1つの枠を分け合い、台帳には入口ごとに1行ずつ書く', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    await commit(counter)
    await commit(counter, { user_id: 'user_a', surface: 'mcp' })
    await commit(counter, { user_id: 'user_a', surface: 'mcp' })
    expect(await check(counter, 3)).toMatchObject({ ok: false, used: 3 })
    clock.t = jstDay(day).resetAt
    await counter.alarm()
    expect(rows()).toEqual([
      { user_id: 'user_a', day: '2026-12-08', surface: 'mcp', calls: 2 },
      { user_id: 'user_a', day: '2026-12-08', surface: 'rest', calls: 1 },
    ])
  })

  test('書き直しても行は増えず、回数を上書きする', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    sqlite.query(`INSERT INTO api_usage_daily (user_id, day, surface, calls) VALUES ('user_a', '2026-12-08', 'rest', 1)`).run()
    await commit(counter)
    await commit(counter)
    clock.t = jstDay(day).resetAt
    await counter.alarm()
    expect(rows()).toEqual([{ user_id: 'user_a', day: '2026-12-08', surface: 'rest', calls: 2 }])
  })

  test('D1 に書けなければ回数を残し、時間をおいて書き直す', async () => {
    const s = fakeState()
    const clock = { t: day }
    const broken: Db = { prepare: () => ({ bind: () => ({ all: () => Promise.reject(new Error('D1 down')) }) }) as never, batch: () => Promise.reject(new Error('D1 down')) }
    const counter = new FreeTierCounter(s.state, { DB: broken }, () => clock.t)
    await commit(counter)
    clock.t = jstDay(day).resetAt
    s.fire()
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    await counter.alarm()
    errors.mockRestore()
    expect(s.map.size).toBe(1)
    expect(s.alarms.at(-1)).toBe(clock.t + LEDGER_RETRY_MS)
    const fixed = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    await fixed.alarm()
    expect(rows()).toEqual([{ user_id: 'user_a', day: '2026-12-08', surface: 'rest', calls: 1 }])
    expect(s.map.size).toBe(0)
  })

  test('DB の binding が無いときも利用者の回数は消さない', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, {}, () => clock.t)
    await commit(counter)
    clock.t = jstDay(day).resetAt
    await counter.alarm()
    expect(s.map.size).toBe(1)
  })

  test('IP の回数は台帳に書かずに消し、今日の回数は残す', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    await commit(counter, null)
    clock.t = jstDay(day).resetAt
    await commit(counter, null)
    s.fire()
    await counter.alarm()
    expect(rows()).toEqual([])
    expect([...s.map.keys()]).toEqual([`count:${jstDay(clock.t).day}:ip`])
    expect(s.alarms.at(-1)).toBe(jstDay(clock.t).resetAt)
  })
})

describe('API の無料枠', () => {
  let db: Db
  let state: ReturnType<typeof fakeState>
  let names: string[]
  let pending: Promise<unknown>[]
  const app = authedApp()
  const executionCtx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {}, props: {} }
  const namespace = (): CounterNamespace => {
    const counter = new FreeTierCounter(state.state)
    return { idFromName: (name) => (names.push(name), name), get: () => ({ fetch: (r) => counter.fetch(r) }) }
  }
  const used = () =>
    [...state.map].filter(([k]) => k.startsWith(`count:${jstDay(Date.now()).day}:`)).reduce((sum, [, v]) => sum + (v as { count: number }).count, 0)
  const limit = (n: number) => state.map.set(`count:${jstDay(Date.now()).day}:ip`, { day: jstDay(Date.now()).day, count: n, ledger: null })
  const settle = async () => {
    await Promise.all(pending)
    pending = []
  }
  const IP = { 'CF-Connecting-IP': '203.0.113.7' }
  const rest = async (path = '/v1/jurisdictions', env: object = { DB: db, FREE_TIER: namespace() }) => {
    const res = await app.request(path, { headers: IP }, env, executionCtx)
    await settle()
    return res
  }
  const MCP_HEADERS = { ...IP, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const mcp = async (body: unknown) => {
    const res = await app.request('/mcp', { method: 'POST', headers: MCP_HEADERS, body: JSON.stringify(body) }, { DB: db, FREE_TIER: namespace() }, executionCtx)
    const text = await res.text()
    await settle()
    return { status: res.status, body: JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) }
  }
  const call = (name: string, args: object, id = 7) => mcp({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } })

  beforeEach(() => {
    ;({ db } = testDb())
    state = fakeState()
    names = []
    pending = []
  })

  test('REST は IP ではなく利用者ごとに数え、残りの回数を header で返す', async () => {
    const res = await rest()
    expect(res.status).toBe(200)
    expect(res.headers.get('RateLimit-Policy')).toBe('"free";q=200;w=86400')
    expect(res.headers.get('RateLimit')).toStartWith('"free";r=199;')
    expect(names.every((n) => n === `user:${TEST_USER_ID}`)).toBe(true)
    expect(used()).toBe(1)
    const commitBody = state.map.get(`count:${jstDay(Date.now()).day}:rest`) as { ledger: unknown }
    expect(commitBody.ledger).toEqual({ user_id: TEST_USER_ID, surface: 'rest' })
  })

  test('REST は 2xx だけを数え、4xx は数えない', async () => {
    expect((await rest(`/v1/expenditures/lines/${charId('f')}`)).status).toBe(404)
    expect((await rest('/v1/jurisdictions?prefecture_code=x')).status).toBe(400)
    expect((await rest('/v1/no-such-path')).status).toBe(404)
    expect(used()).toBe(0)
    expect((await rest()).status).toBe(200)
    expect(used()).toBe(1)
  })

  test('REST は枠を超えると 429 で、理由・戻る時刻・相談先を返し、数えない', async () => {
    limit(200)
    const res = await rest()
    expect(res.status).toBe(429)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    const body = (await res.json()) as { error: { code: string; message: string; free_tier: { reset_at: string }; more: { contact: string; guide: string } } }
    expect(body.error.code).toBe('RESOURCE_EXHAUSTED')
    expect(body.error.message).toStartWith('風土記の無料枠（1人の利用者につき1日 200 回）')
    expect(body.error.message).toContain('support@fudoki.dev')
    expect(new Date(body.error.free_tier.reset_at).getTime()).toBe(jstDay(Date.now()).resetAt)
    expect(body.error.more).toEqual({ contact: 'mailto:support@fudoki.dev', guide: 'https://docs.fudoki.dev/limits' })
    expect(used()).toBe(200)
  })

  test('MCP は匿名のまま IP ごとに数え、isError でない tools/call だけを数える', async () => {
    expect((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).status).toBe(200)
    expect(names).toEqual([])
    const bad = await call('get_expenditure_subject', { subject_id: charId('f') })
    expect(bad.body.result.isError).toBe(true)
    expect(used()).toBe(0)
    const ok = await call('list_jurisdictions', {})
    expect(ok.body.result.isError).toBeUndefined()
    expect(used()).toBe(1)
    expect(names.every((n) => n === '203.0.113.7')).toBe(true)
    expect(state.map.get(`count:${jstDay(Date.now()).day}:ip`)).toMatchObject({ ledger: null })
  })

  test('MCP は枠を超えたら AI が読める tool のエラーで返す', async () => {
    limit(1000)
    const res = await call('list_jurisdictions', {})
    expect(res.status).toBe(200)
    expect(res.body.id).toBe(7)
    expect(res.body.result.isError).toBe(true)
    const error = JSON.parse(res.body.result.content[0].text).error
    expect(error.code).toBe('RESOURCE_EXHAUSTED')
    expect(error.message).toStartWith('風土記の無料枠（1つの IP から')
    expect(res.body.result.resultType).toBe('complete')
  })

  test('binding が無い・数えるのに失敗したときは通す', async () => {
    expect((await rest('/v1/jurisdictions', { DB: db })).status).toBe(200)
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const broken: CounterNamespace = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('', { status: 500 }) }) }
    expect((await rest('/v1/jurisdictions', { DB: db, FREE_TIER: broken })).status).toBe(200)
    errors.mockRestore()
  })

  test('GA4 には、REST は利用者 ID を鍵つきの hash にして送る', async () => {
    const bodies: string[] = []
    const fetcher = spyOn(globalThis, 'fetch').mockImplementation((async (_url: string, init: RequestInit) => (bodies.push(String(init.body)), new Response())) as never)
    await rest('/v1/jurisdictions', { DB: db, GA_API_SECRET: 'ga', API_CALLER_KEY: 'key' })
    fetcher.mockRestore()
    expect(bodies).toHaveLength(1)
    const sent = JSON.parse(bodies[0]!)
    expect(sent.client_id).toBe((await gaPayload({ surface: 'rest', endpoint: '', status: 200, client: '', exceeded: false, caller: TEST_USER_ID, day: 0 }, 'key')).client_id)
    expect(bodies[0]).not.toContain(TEST_USER_ID)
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
