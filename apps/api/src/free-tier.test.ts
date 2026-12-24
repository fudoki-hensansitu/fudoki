import { beforeEach, describe, expect, spyOn, test } from 'bun:test'
import type { Database } from 'bun:sqlite'
import { gaPayload, sendApiCall } from './api-analytics'
import { exceededBody, freeTierHeaders, FreeTierCounter, HOLD_MS, jstDay, LEDGER_RETRY_MS, type CounterNamespace } from './free-tier'
import { callerKey } from './shared/http'
import type { Db } from './shared/repository/db'
import { charId, testDb } from './testing'
import { createApp } from './app'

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
const commit = (counter: FreeTierCounter, hold?: string) => post(counter, 'commit', { hold })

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
    await commit(counter, first.hold)
    await commit(counter, third.hold)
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
    await Promise.all(takes.filter((t) => t.ok).map((t) => commit(counter, t.hold)))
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
})

describe('日の替わり', () => {
  let db: Db
  let sqlite: Database
  const day = Date.UTC(2026, 11, 8, 3, 0, 0)
  const rows = () => sqlite.query('SELECT user_id, day, surface, calls FROM api_usage_daily').all()
  const oldUserCount = (s: ReturnType<typeof fakeState>) =>
    s.map.set(`count:${jstDay(day).day}:rest`, { day: jstDay(day).day, count: 3, ledger: { user_id: 'user_a', surface: 'rest' } })

  beforeEach(() => {
    ;({ db, sqlite } = testDb())
  })

  test('IP の回数は台帳に書かずに消し、今日の回数は残す', async () => {
    const s = fakeState()
    const clock = { t: day }
    const counter = new FreeTierCounter(s.state, { DB: db }, () => clock.t)
    await commit(counter)
    clock.t = jstDay(day).resetAt
    await commit(counter)
    s.fire()
    await counter.alarm()
    expect(rows()).toEqual([])
    expect([...s.map.keys()]).toEqual([`count:${jstDay(clock.t).day}:ip`])
    expect(s.alarms.at(-1)).toBe(jstDay(clock.t).resetAt)
  })

  test('platform に切り替える前に溜まった利用者の回数は、台帳に書けてから消し、書けなければ時間をおいて書き直す', async () => {
    const s = fakeState()
    oldUserCount(s)
    const now = jstDay(day).resetAt
    const broken: Db = { prepare: () => ({ bind: () => ({ all: () => Promise.reject(new Error('D1 down')) }) }) as never, batch: () => Promise.reject(new Error('D1 down')) }
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    await new FreeTierCounter(s.state, { DB: broken }, () => now).alarm()
    errors.mockRestore()
    expect(s.map.size).toBe(1)
    expect(s.alarms.at(-1)).toBe(now + LEDGER_RETRY_MS)
    await new FreeTierCounter(s.state, { DB: db }, () => now).alarm()
    expect(rows()).toEqual([{ user_id: 'user_a', day: '2026-12-08', surface: 'rest', calls: 3 }])
    expect(s.map.size).toBe(0)
  })

  test('DB の binding が無いときも利用者の回数は消さない', async () => {
    const s = fakeState()
    oldUserCount(s)
    await new FreeTierCounter(s.state, {}, () => jstDay(day).resetAt).alarm()
    expect(s.map.size).toBe(1)
  })
})

describe('使い切ったときの応答', () => {
  test('月の枠は、その月の長さと、翌月1日の日本時間の0時までの秒数を返す', () => {
    const quota = { window: 'month' as const, limit: 1500, used: 1500, resetAt: Date.parse('2027-03-01T00:00:00+09:00') }
    const now = Date.parse('2027-02-28T23:00:00+09:00')
    expect(freeTierHeaders(quota, now)).toEqual({ 'RateLimit-Policy': `"free";q=1500;w=${28 * 86400}`, RateLimit: '"free";r=0;t=3600' })
    expect(freeTierHeaders({ ...quota, used: 1, resetAt: Date.parse('2027-01-01T00:00:00+09:00') }, now)['RateLimit-Policy']).toBe(`"free";q=1500;w=${31 * 86400}`)
    expect(exceededBody(quota, now)).toEqual({
      error: {
        code: 429,
        message:
          '風土記の無料枠（1つの組織につき1か月 1,500 回）を使い切りました。日本時間の2027年3月1日 0時（2027-03-01T00:00:00+09:00）に戻ります。追加で使う場合は support@fudoki.dev へ連絡してください。',
        status: 'RESOURCE_EXHAUSTED',
        details: [
          {
            '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
            reason: 'FREE_TIER_EXCEEDED',
            domain: 'api.fudoki.dev',
            metadata: { limit: '1500', used: '1500', window: 'month', time_zone: 'Asia/Tokyo', reset_time: '2027-03-01T00:00:00+09:00' },
          },
          { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3600s' },
          {
            '@type': 'type.googleapis.com/google.rpc.Help',
            links: [
              { description: '回数の上限', url: 'https://docs.fudoki.dev/limits' },
              { description: '追加で使う場合の連絡先', url: 'mailto:support@fudoki.dev' },
            ],
          },
        ],
      },
    })
  })
})

describe('MCP の無料枠', () => {
  let db: Db
  let state: ReturnType<typeof fakeState>
  let names: string[]
  let pending: Promise<unknown>[]
  const app = createApp()
  const executionCtx = { waitUntil: (p: Promise<unknown>) => void pending.push(p), passThroughOnException() {}, props: {} }
  const namespace = (): CounterNamespace => {
    const counter = new FreeTierCounter(state.state)
    return { idFromName: (name) => (names.push(name), name), get: () => ({ fetch: (r) => counter.fetch(r) }) }
  }
  const key = () => `count:${jstDay(Date.now()).day}:ip`
  const used = () => (state.map.get(key()) as { count: number } | undefined)?.count ?? 0
  const MCP_HEADERS = { 'CF-Connecting-IP': '203.0.113.7', 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }
  const mcp = async (body: unknown, env: object = { FREE_TIER: namespace() }) => {
    const res = await app.request('/mcp', { method: 'POST', headers: MCP_HEADERS, body: JSON.stringify(body) }, { DB: db, ...env }, executionCtx as never)
    const text = await res.text()
    await Promise.all(pending)
    pending = []
    return { status: res.status, headers: res.headers, body: JSON.parse(/^data: (.*)$/m.exec(text)?.[1] ?? text) }
  }
  const call = (name: string, args: object, env?: object) => mcp({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name, arguments: args } }, env)

  beforeEach(() => {
    ;({ db } = testDb())
    state = fakeState()
    names = []
    pending = []
  })

  test('匿名のまま IP ごとに数え、isError でない tools/call だけを数える', async () => {
    expect((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })).status).toBe(200)
    expect(names).toEqual([])
    const bad = await call('get_expenditure_subject', { subject_id: charId('f') })
    expect(bad.body.result.isError).toBe(true)
    expect(used()).toBe(0)
    const ok = await call('list_jurisdictions', {})
    expect(ok.body.result.isError).toBeUndefined()
    expect(ok.headers.get('RateLimit-Policy')).toBe('"free";q=200;w=86400')
    expect(ok.headers.get('RateLimit')).toStartWith('"free";r=199;')
    expect(used()).toBe(1)
    expect(names.every((n) => n === '203.0.113.7')).toBe(true)
  })

  test('枠を超えたら AI が読める tool のエラーで返し、数えない', async () => {
    state.map.set(key(), { day: jstDay(Date.now()).day, count: 200, ledger: null })
    const res = await call('list_jurisdictions', {})
    expect(res.status).toBe(200)
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(0)
    expect(res.body.id).toBe(7)
    expect(res.body.result.isError).toBe(true)
    const error = JSON.parse(res.body.result.content[0].text).error
    expect(error.status).toBe('RESOURCE_EXHAUSTED')
    expect(error.details[0].metadata.window).toBe('day')
    expect(error.message).toStartWith('風土記の無料枠（1つの IP から1日 200 回）を使い切りました。日本時間の0時（')
    expect(error.message).toEndWith('追加で使う場合は support@fudoki.dev へ連絡してください。')
    expect(used()).toBe(200)
    expect(res.body.result.resultType).toBe('complete')
  })

  test('binding が無い・数えるのに失敗したときは通す', async () => {
    expect((await call('list_jurisdictions', {}, {})).body.result.isError).toBeUndefined()
    const errors = spyOn(console, 'error').mockImplementation(() => {})
    const broken: CounterNamespace = { idFromName: (n) => n, get: () => ({ fetch: async () => new Response('', { status: 500 }) }) }
    expect((await call('list_jurisdictions', {}, { FREE_TIER: broken })).body.result.isError).toBeUndefined()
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
