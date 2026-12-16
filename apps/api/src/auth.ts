import type { Context, Next } from 'hono'
import { callerKey } from './shared/http'
import { errorBody } from './shared/domain'

export const API_KEY_PERMISSION = 'fudoki:read'
export const MAX_KEY_LENGTH = 512
export const CALLS_PER_MINUTE = 60
export const FAILURES_PER_MINUTE = 10

const PLATFORM_VERIFY_URL = 'https://platform/internal/api-keys/verify'
const VERDICT_TTL_SECONDS = 300
const BLOCK_SECONDS = 60
const PLATFORM_TIMEOUT_MS = 5_000
const CREDENTIAL_QUERY = ['api_key', 'key', 'token', 'access_token']

export interface ApiUser {
  userId: string
  organizationId: string
}

export type Verdict = ({ kind: 'ok'; permissions: string[] } & ApiUser) | { kind: 'invalid' }

export interface VerdictCache {
  match(request: Request): Promise<Response | undefined>
  put(request: Request, response: Response): Promise<void>
}

export interface Fetcher {
  fetch(request: Request): Promise<Response>
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

export interface AuthEnv {
  PLATFORM?: Fetcher
  PLATFORM_INTERNAL_SECRET?: string
  API_KEY_FAILURES?: RateLimiter
  API_CALLER_LIMIT?: RateLimiter
}

export interface AuthDeps {
  cache: () => VerdictCache
}

export const workerAuthDeps: AuthDeps = {
  cache: () => (globalThis as unknown as { caches: { default: VerdictCache } }).caches.default,
}

export class AuthUnavailable extends Error {}

export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer +(\S+)$/i.exec(header ?? '')
  return m ? m[1]! : null
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const cacheRequest = async (kind: string, value: string) => new Request(`https://auth-cache.api.fudoki.dev/${kind}/${await sha256Hex(value)}`)

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((p) => typeof p === 'string')

export function parseVerdict(body: unknown): Verdict | null {
  const b = body as { user_id?: unknown; organization_id?: unknown; permissions?: unknown } | null
  if (typeof b?.user_id !== 'string' || !b.user_id || typeof b.organization_id !== 'string' || !isStringArray(b.permissions)) return null
  return { kind: 'ok', userId: b.user_id, organizationId: b.organization_id, permissions: b.permissions }
}

async function askPlatform(env: AuthEnv, key: string): Promise<Verdict> {
  if (!env.PLATFORM || !env.PLATFORM_INTERNAL_SECRET) {
    console.error('PLATFORM の binding か PLATFORM_INTERNAL_SECRET が無い')
    throw new AuthUnavailable()
  }
  let res: Response
  try {
    res = await env.PLATFORM.fetch(
      new Request(PLATFORM_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-internal-secret': env.PLATFORM_INTERNAL_SECRET },
        body: JSON.stringify({ key }),
        signal: AbortSignal.timeout(PLATFORM_TIMEOUT_MS),
      })
    )
  } catch (e) {
    console.error('platform の API キーの確認に失敗', e instanceof Error ? e.name : 'unknown')
    throw new AuthUnavailable()
  }
  if (res.status === 401) return { kind: 'invalid' }
  if (!res.ok) {
    console.error('platform の API キーの確認が', res.status, 'を返した')
    throw new AuthUnavailable()
  }
  const verdict = parseVerdict(await res.json().catch(() => null))
  if (!verdict) {
    console.error('platform の API キーの確認の応答を読めない')
    throw new AuthUnavailable()
  }
  return verdict
}

export async function verifyKey(deps: AuthDeps, env: AuthEnv, key: string, ip: string): Promise<Verdict | 'blocked'> {
  const cacheKey = await cacheRequest('api-key', key)
  const hit = await deps.cache().match(cacheKey)
  const cached = hit ? ((await hit.json()) as Verdict) : null
  if (cached && cached.kind !== 'invalid') return cached
  if (await deps.cache().match(await cacheRequest('blocked-ip', ip))) return 'blocked'
  if (cached) return cached
  const verdict = await askPlatform(env, key)
  await deps.cache().put(cacheKey, new Response(JSON.stringify(verdict), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${VERDICT_TTL_SECONDS}` } }))
  return verdict
}

async function recordFailure(deps: AuthDeps, env: AuthEnv, ip: string): Promise<boolean> {
  if (!env.API_KEY_FAILURES) return false
  const { success } = await env.API_KEY_FAILURES.limit({ key: ip })
  if (success) return false
  await deps.cache().put(await cacheRequest('blocked-ip', ip), new Response('1', { headers: { 'Cache-Control': `max-age=${BLOCK_SECONDS}` } }))
  return true
}

const challenge = (invalid: boolean) => ({ 'WWW-Authenticate': invalid ? 'Bearer error="invalid_token"' : 'Bearer' })

export const burstHeaders = (remaining: number) => ({
  'RateLimit-Policy': `"burst";q=${CALLS_PER_MINUTE};w=60`,
  RateLimit: `"burst";r=${remaining};t=60`,
  'Retry-After': '60',
})

type Vars = { Bindings: AuthEnv; Variables: { user: ApiUser } }

export function apiKeyAuth(deps: AuthDeps) {
  return async (c: Context<Vars>, next: Next) => {
    const query = new URL(c.req.url).searchParams
    if (CREDENTIAL_QUERY.some((name) => query.has(name)))
      return c.json(errorBody('INVALID_ARGUMENT', 'API キーは query に付けず、Authorization: Bearer <API キー> の header で送ってください'), 400)
    const key = bearerToken(c.req.header('authorization'))
    if (!key)
      return c.json(errorBody('UNAUTHENTICATED', 'Authorization: Bearer <API キー> の header が要ります。キーは https://platform.fudoki.dev で発行できます'), 401, challenge(false))

    const ip = callerKey(c.req.header('cf-connecting-ip') ?? '')
    const tooMany = () => c.json(errorBody('RESOURCE_EXHAUSTED', 'API キーの確認に続けて失敗しました。60秒おいて試してください'), 429, { 'Retry-After': '60' })
    let verdict: Verdict | 'blocked'
    try {
      verdict = key.length > MAX_KEY_LENGTH ? { kind: 'invalid' } : await verifyKey(deps, c.env, key, ip)
    } catch (e) {
      if (!(e instanceof AuthUnavailable)) throw e
      return c.json(errorBody('UNAVAILABLE', 'API キーを確かめられませんでした。時間をおいて試してください'), 503, { 'Retry-After': '30' })
    }
    if (verdict === 'blocked') return tooMany()
    if (verdict.kind === 'invalid') {
      if (await recordFailure(deps, c.env, ip)) return tooMany()
      return c.json(errorBody('UNAUTHENTICATED', 'API キーが無効です'), 401, challenge(true))
    }
    if (!verdict.permissions.includes(API_KEY_PERMISSION))
      return c.json(errorBody('PERMISSION_DENIED', `この API キーには ${API_KEY_PERMISSION} の権限がありません`), 403)
    if (c.env.API_CALLER_LIMIT && !(await c.env.API_CALLER_LIMIT.limit({ key: verdict.userId })).success)
      return c.json(errorBody('RESOURCE_EXHAUSTED', `呼び出しは1人の利用者につき1分 ${CALLS_PER_MINUTE} 回までです。時間をおいて試してください`), 429, burstHeaders(0))
    c.set('user', { userId: verdict.userId, organizationId: verdict.organizationId })
    return next()
  }
}
