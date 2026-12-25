import { errorBody } from './shared/domain'
import type { Db } from './shared/repository/db'

const FREE_TIER_GUIDE = 'https://docs.fudoki.dev/limits'
const FREE_TIER_CONTACT = 'support@fudoki.dev'
export const LEDGER_RETRY_MS = 10 * 60_000
export const HOLD_MS = 60_000

const DAY_MS = 86_400_000
const JST_MS = 9 * 3_600_000

export function jstDay(now: number): { day: number; resetAt: number } {
  const day = Math.floor((now + JST_MS) / DAY_MS)
  return { day, resetAt: (day + 1) * DAY_MS - JST_MS }
}

const jstDate = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10)

interface Take {
  ok: boolean
  used: number
  limit: number
  resetAt: number
  hold?: string
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0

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
interface Ledger {
  user_id: string
  surface: 'rest' | 'mcp'
}
interface DayCount {
  day: number
  count: number
  ledger: Ledger | null
}

const COUNT_PREFIX = 'count:'
const ipCountKey = (day: number) => `${COUNT_PREFIX}${day}:ip`

async function writeLedger(db: Db, entry: DayCount & { ledger: Ledger }): Promise<void> {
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
    const input = (await request.json().catch(() => null)) as { limit?: unknown; hold?: unknown } | null
    const path = new URL(request.url).pathname
    const hold = typeof input?.hold === 'string' ? input.hold : undefined
    if (path === '/reserve') {
      const limit = input?.limit
      if (!positive(limit)) return Response.json({ error: '上限が不正です' }, { status: 400 })
      return this.state.blockConcurrencyWhile(async () => {
        const now = this.now()
        const { day, resetAt } = jstDay(now)
        for (const [key, until] of this.holds) if (until <= now) this.holds.delete(key)
        const used = (await this.countOn(day)) + this.holds.size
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
      return this.state.blockConcurrencyWhile(async () => {
        if (hold) this.holds.delete(hold)
        const { day, resetAt } = jstDay(this.now())
        await this.state.storage.put(ipCountKey(day), { day, count: (await this.countOn(day)) + 1, ledger: null } satisfies DayCount)
        if ((await this.state.storage.getAlarm()) === null) await this.state.storage.setAlarm(resetAt)
        return Response.json({})
      })
    }
    return Response.json({ error: '知らない操作です' }, { status: 404 })
  }

  private async countOn(day: number): Promise<number> {
    return (await this.state.storage.get<DayCount>(ipCountKey(day)))?.count ?? 0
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

export interface Quota {
  limit: number
  used: number
  resetTime: number
}

const secondsLeft = (quota: Quota, now: number) => Math.max(1, Math.ceil((quota.resetTime - now) / 1000))

function monthSeconds({ resetTime }: Quota): number {
  const reset = new Date(resetTime + JST_MS)
  return (reset.getTime() - Date.UTC(reset.getUTCFullYear(), reset.getUTCMonth() - 1)) / 1000
}

export const freeTierHeaders = (quota: Quota, now: number): Record<string, string> => ({
  'RateLimit-Policy': `"free";q=${quota.limit};w=${monthSeconds(quota)}`,
  RateLimit: `"free";r=${Math.max(0, quota.limit - quota.used)};t=${secondsLeft(quota, now)}`,
})

export const retryAfter = (quota: Quota, now: number) => ({ 'Retry-After': String(secondsLeft(quota, now)) })

const jstIso = (ms: number) => `${new Date(ms + JST_MS).toISOString().slice(0, 19)}+09:00`

export function exceededBody(quota: Quota, now: number) {
  const reset = new Date(quota.resetTime + JST_MS)
  const resetTime = jstIso(quota.resetTime)
  return errorBody(
    'FREE_TIER_EXCEEDED',
    `風土記の無料枠（1つの組織につき1か月 ${quota.limit.toLocaleString('en-US')} 回）を使い切りました。` +
      `日本時間の${reset.getUTCFullYear()}年${reset.getUTCMonth() + 1}月${reset.getUTCDate()}日 0時（${resetTime}）に戻ります。追加で使う場合は ${FREE_TIER_CONTACT} へ連絡してください。`,
    {
      metadata: { limit: String(quota.limit), used: String(quota.used), window: 'month', time_zone: 'Asia/Tokyo', reset_time: resetTime },
      retrySeconds: secondsLeft(quota, now),
      links: [
        { description: '回数の上限', url: FREE_TIER_GUIDE },
        { description: '追加で使う場合の連絡先', url: `mailto:${FREE_TIER_CONTACT}` },
      ],
    }
  )
}
