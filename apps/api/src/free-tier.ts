export const FREE_TIER_PER_DAY = 200
export const FREE_TIER_GUIDE = 'https://docs.fudoki.dev/limits'
export const FREE_TIER_CONTACT = 'support@fudoki.dev'

const DAY_MS = 86_400_000
const JST_MS = 9 * 3_600_000

export function jstDay(now: number): { day: number; resetAt: number } {
  const day = Math.floor((now + JST_MS) / DAY_MS)
  return { day, resetAt: (day + 1) * DAY_MS - JST_MS }
}

function ipv6Groups(ip: string): string[] | null {
  const [head, tail, ...rest] = ip.split('::')
  if (rest.length > 0) return null
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const fill = tail === undefined ? 0 : 8 - left.length - right.length
  if (fill < 0) return null
  const groups = [...left, ...Array<string>(fill).fill('0'), ...right]
  return groups.length === 8 && groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g)) ? groups.map((g) => g.toLowerCase().padStart(4, '0')) : null
}

export function callerKey(ip: string): string {
  if (!ip) return 'unknown'
  if (!ip.includes(':')) return ip
  const groups = ipv6Groups(ip)
  return groups ? `${groups.slice(0, 4).join(':')}::/64` : ip
}

export interface Take {
  ok: boolean
  used: number
  limit: number
  resetAt: number
}

export interface FreeTier {
  take(caller: string): Promise<Take>
}

export interface CounterNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0

export function freeTierOf(namespace: CounterNamespace | undefined, limit = FREE_TIER_PER_DAY): FreeTier | undefined {
  if (!namespace) return undefined
  return {
    async take(caller) {
      const response = await namespace.get(namespace.idFromName(caller)).fetch(
        new Request('https://free-tier.internal/take', { method: 'POST', body: JSON.stringify({ limit }) })
      )
      if (!response.ok) throw new Error(`無料枠の記録に失敗: ${response.status}`)
      const body = (await response.json()) as Partial<Take>
      if (typeof body.ok === 'boolean' && count(body.used) && positive(body.limit) && positive(body.resetAt)) return body as Take
      throw new Error('無料枠の記録の応答が不正')
    },
  }
}

interface Storage {
  get<T>(key: string): Promise<T | undefined>
  put(key: string, value: unknown): Promise<void>
  setAlarm(at: number): Promise<void>
  deleteAll(): Promise<void>
}
interface State {
  storage: Storage
  blockConcurrencyWhile<T>(fn: () => Promise<T>): Promise<T>
}
interface Counter {
  day: number
  count: number
}

export class FreeTierCounter {
  constructor(
    private readonly state: State,
    _env?: unknown,
    private readonly now: () => number = Date.now
  ) {}

  async fetch(request: Request): Promise<Response> {
    const input = (await request.json().catch(() => null)) as { limit?: unknown } | null
    if (!positive(input?.limit)) return Response.json({ error: '上限が不正です' }, { status: 400 })
    const limit = input.limit
    return this.state.blockConcurrencyWhile(async () => {
      const { day, resetAt } = jstDay(this.now())
      const stored = await this.state.storage.get<Counter>('count')
      const used = stored?.day === day ? stored.count : 0
      if (used >= limit) return Response.json({ ok: false, used, limit, resetAt } satisfies Take)
      await this.state.storage.put('count', { day, count: used + 1 } satisfies Counter)
      if (stored?.day !== day) await this.state.storage.setAlarm(resetAt)
      return Response.json({ ok: true, used: used + 1, limit, resetAt } satisfies Take)
    })
  }

  async alarm(): Promise<void> {
    await this.state.storage.deleteAll()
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

export function exceededBody(take: Take, now: number) {
  const resetAt = jstIso(take.resetAt)
  return {
    error: {
      code: 'RESOURCE_EXHAUSTED',
      message:
        `fudoki API プラットフォームの無料枠（1つの IP から1日 ${take.limit.toLocaleString('en-US')} 回）を使い切りました。` +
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
