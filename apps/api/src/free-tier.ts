import type { Db } from './shared/repository/db'

export const FREE_TIER_PER_DAY = 200
export const FREE_TIER_GUIDE = 'https://docs.fudoki.dev/limits'
export const FREE_TIER_CONTACT = 'support@fudoki.dev'
export const LEDGER_RETRY_MS = 10 * 60_000
export const HOLD_MS = 60_000

const DAY_MS = 86_400_000
const JST_MS = 9 * 3_600_000

export function jstDay(now: number): { day: number; resetAt: number } {
  const day = Math.floor((now + JST_MS) / DAY_MS)
  return { day, resetAt: (day + 1) * DAY_MS - JST_MS }
}

export const jstDate = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10)

export type Surface = 'rest' | 'mcp'

export type Caller = { kind: 'user'; userId: string; surface: Surface } | { kind: 'ip'; key: string }

export const counterName = (caller: Caller) => (caller.kind === 'user' ? `user:${caller.userId}` : caller.key)

export interface Ledger {
  user_id: string
  surface: Surface
}

const ledgerOf = (caller: Caller): Ledger | null => (caller.kind === 'user' ? { user_id: caller.userId, surface: caller.surface } : null)

export interface Take {
  ok: boolean
  used: number
  limit: number
  resetAt: number
  hold?: string
}

export interface FreeTier {
  reserve(caller: Caller): Promise<Take>
  commit(caller: Caller, hold: string | undefined): Promise<void>
  release(caller: Caller, hold: string): Promise<void>
}

export interface CounterNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

export function freeTierOf(namespace: CounterNamespace | undefined, limit = FREE_TIER_PER_DAY): FreeTier | undefined {
  if (!namespace) return undefined
  const call = async (caller: Caller, path: 'reserve' | 'commit' | 'release', body: unknown) => {
    const response = await namespace.get(namespace.idFromName(counterName(caller))).fetch(
      new Request(`https://free-tier.internal/${path}`, { method: 'POST', body: JSON.stringify(body) })
    )
    if (!response.ok) throw new Error(`無料枠の記録に失敗: ${response.status}`)
    return response.json() as Promise<Partial<Take>>
  }
  return {
    async reserve(caller) {
      const body = await call(caller, 'reserve', { limit })
      if (typeof body.ok === 'boolean' && count(body.used) && positive(body.limit) && positive(body.resetAt) && (!body.ok || typeof body.hold === 'string'))
        return body as Take
      throw new Error('無料枠の記録の応答が不正')
    },
    async commit(caller, hold) {
      await call(caller, 'commit', { ledger: ledgerOf(caller), hold })
    },
    async release(caller, hold) {
      await call(caller, 'release', { hold })
    },
  }
}

interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  list<T>(options: { prefix: string }): Promise<Map<string, T>>
  delete(keys: string[]): Promise<number>
  getAlarm(): Promise<number | null>
  setAlarm(at: number): Promise<void>
  deleteAll(): Promise<void>
}
interface State {
  storage: Storage
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>
}
interface DayCount {
  day: number
  count: number
  ledger: Ledger | null
}

const COUNT_PREFIX = 'count:'
const isLedger = (v: unknown): v is Ledger | null =>
  v === null || (typeof (v as Ledger)?.user_id === 'string' && !!(v as Ledger).user_id && ((v as Ledger).surface === 'rest' || (v as Ledger).surface === 'mcp'))

export async function writeLedger(db: Db, entry: DayCount & { ledger: Ledger }): Promise<void> {
  await db
    .prepare(
      'INSERT INTO api_usage_daily (user_id, day, surface, calls) VALUES (?, ?, ?, ?) ON CONFLICT (user_id, day, surface) DO UPDATE SET calls = excluded.calls'
    )
    .bind(entry.ledger.user_id, jstDate(entry.day), entry.ledger.surface, entry.count)
    .all()
}

export class FreeTierCounter {
  private readonly holds = new Map<string, number>()

  constructor(
    private readonly state: State,
    private readonly env: { DB?: Db } = {},
    private readonly now: () => number = Date.now
  ) {}

  async fetch(request: Request): Promise<Response> {
    const input = (await request.json().catch(() => null)) as { limit?: unknown; ledger?: unknown; hold?: unknown } | null
    const path = new URL(request.url).pathname
    const hold = typeof input?.hold === 'string' ? input.hold : undefined
    if (path === '/reserve') {
      const limit = input?.limit
      if (!positive(limit)) return Response.json({ error: '上限が不正です' }, { status: 400 })
      return this.state.blockConcurrencyWhile(async () => {
        const now = this.now()
        const { day, resetAt } = jstDay(now)
        for (const [key, until] of this.holds) if (until <= now) this.holds.delete(key)
        const used = (await this.usedOn(day)) + this.holds.size
        if (used >= limit) return Response.json({ ok: false, used, limit, resetAt } satisfies Take)
        const id = crypto.randomUUID()
        this.holds.set(id, now + HOLD_MS)
        return Response.json({ ok: true, used, limit, resetAt, hold: id } satisfies Take)
      })
    }
    if (path === '/release') {
      if (hold) this.holds.delete(hold)
      return Response.json({})
    }
    if (path === '/commit') {
      const ledger = input?.ledger ?? null
      if (!isLedger(ledger)) return Response.json({ error: '台帳の宛先が不正です' }, { status: 400 })
      return this.state.blockConcurrencyWhile(async () => {
        if (hold) this.holds.delete(hold)
        const { day, resetAt } = jstDay(this.now())
        const key = `${COUNT_PREFIX}${day}:${ledger?.surface ?? 'ip'}`
        const count = ((await this.state.storage.get<DayCount>(key))?.count ?? 0) + 1
        await this.state.storage.put(key, { day, count, ledger } satisfies DayCount)
        if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(resetAt)
        return Response.json({ used: await this.usedOn(day), resetAt })
      })
    }
    return Response.json({ error: '知らない操作です' }, { status: 404 })
  }

  private async usedOn(day: number): Promise<number> {
    const entries = await this.state.storage.list<DayCount>({ prefix: `${COUNT_PREFIX}${day}:` })
    return [...entries.values()].reduce((sum, entry) => sum + entry.count, 0)
  }

  async alarm(): Promise<void> {
    const now = this.now()
    const { day: today, resetAt } = jstDay(now)
    const entries = await this.state.storage.list<DayCount>({ prefix: COUNT_PREFIX })
    const past = [...entries].filter(([, v]) => v.day < today)
    const done: string[] = []
    for (const [key, entry] of past) {
      if (entry.ledger) {
        if (!this.env.DB) continue
        try {
          await writeLedger(this.env.DB, { ...entry, ledger: entry.ledger })
        } catch (e) {
          console.error('無料枠の回数を台帳に書けない', e instanceof Error ? e.message : 'unknown')
          continue
        }
      }
      done.push(key)
    }
    await this.state.blockConcurrencyWhile(async () => {
      if (done.length > 0) await this.state.storage.delete(done)
      const left = (await this.state.storage.list<DayCount>({ prefix: COUNT_PREFIX })).size
      if (done.length < past.length) await this.state.storage.setAlarm(now + LEDGER_RETRY_MS)
      else if (left > 0) await this.state.storage.setAlarm(resetAt)
      else await this.state.storage.deleteAll()
    })
  }
}

export function freeTierHeaders(take: Take, now: number): Record<string, string> {
  const seconds = Math.max(1, Math.ceil((take.resetAt - now) / 1000))
  const headers: Record<string, string> = {
    'RateLimit-Policy': `"free";q=${take.limit};w=86400`,
    RateLimit: `"free";r=${Math.max(0, take.limit - take.used)};t=${seconds}`,
  }
  if (!take.ok) headers['Retry-After'] = String(seconds)
  return headers
}

const jstIso = (ms: number) => `${new Date(ms + JST_MS).toISOString().slice(0, 19)}+09:00`

export function exceededBody(take: Take, now: number, caller: Caller) {
  const resetAt = jstIso(take.resetAt)
  const unit = caller.kind === 'user' ? '1人の利用者につき' : '1つの IP から'
  return {
    error: {
      code: 'RESOURCE_EXHAUSTED',
      message:
        `風土記の無料枠（${unit}1日 ${take.limit.toLocaleString('en-US')} 回）を使い切りました。` +
        `日本時間の0時（${resetAt}）に戻ります。もっと使うときは ${FREE_TIER_CONTACT} に用途と1日の回数を送ってください。`,
      free_tier: {
        limit: take.limit,
        used: take.used,
        window: 'day',
        timezone: 'Asia/Tokyo',
        reset_at: resetAt,
        retry_after_seconds: Math.max(1, Math.ceil((take.resetAt - now) / 1000)),
      },
      more: { contact: `mailto:${FREE_TIER_CONTACT}`, guide: FREE_TIER_GUIDE },
    },
  }
}
