import type { Context, Next } from 'hono'
import { errorBody } from './shared/domain'

export const MAX_KEY_LENGTH = 512

const VERDICT_TTL_SECONDS = 300
const PLATFORM_TIMEOUT_MS = 5_000
const CREDENTIAL_QUERY = ['api_key', 'key', 'token', 'access_token']

export interface ApiUser {
  userId: string
  organizationId: string
}

export type Verdict = ({ kind: 'ok' } & ApiUser) | { kind: 'invalid' }

export interface VerdictCache {
  match(request: Request): Promise<Response | undefined>
  put(request: Request, response: Response): Promise<void>
}

export interface ApiKeysRpc {
  verify(key: string): Promise<unknown>
}

export interface AuthEnv {
  PLATFORM?: ApiKeysRpc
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

const cacheRequest = async (key: string) => new Request(`https://auth-cache.api.fudoki.dev/api-key/${await sha256Hex(key)}`)

export function parseVerdict(value: unknown): Verdict | null {
  const v = value as { kind?: unknown; userId?: unknown; organizationId?: unknown } | null
  if (v?.kind === 'invalid') return { kind: 'invalid' }
  if (v?.kind !== 'ok' || typeof v.userId !== 'string' || !v.userId || typeof v.organizationId !== 'string') return null
  return { kind: 'ok', userId: v.userId, organizationId: v.organizationId }
}

async function withTimeout<T>(work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), PLATFORM_TIMEOUT_MS)
  })
  try {
    return await Promise.race([work, expired])
  } finally {
    clearTimeout(timer)
  }
}

async function askPlatform(env: AuthEnv, key: string): Promise<Verdict> {
  if (!env.PLATFORM) {
    console.error('PLATFORM の binding が無い')
    throw new AuthUnavailable()
  }
  let answer: unknown
  try {
    answer = await withTimeout(env.PLATFORM.verify(key))
  } catch (e) {
    console.error('platform の API キーの確認に失敗', e instanceof Error ? e.name : 'unknown')
    throw new AuthUnavailable()
  }
  const verdict = parseVerdict(answer)
  if (!verdict) {
    console.error('platform が API キーを確かめられなかった')
    throw new AuthUnavailable()
  }
  return verdict
}

export async function verifyKey(deps: AuthDeps, env: AuthEnv, key: string): Promise<Verdict> {
  const cacheKey = await cacheRequest(key)
  const hit = await deps.cache().match(cacheKey)
  if (hit) return (await hit.json()) as Verdict
  const verdict = await askPlatform(env, key)
  await deps.cache().put(cacheKey, new Response(JSON.stringify(verdict), { headers: { 'Content-Type': 'application/json', 'Cache-Control': `max-age=${VERDICT_TTL_SECONDS}` } }))
  return verdict
}

const challenge = (invalid: boolean) => ({ 'WWW-Authenticate': invalid ? 'Bearer error="invalid_token"' : 'Bearer' })

type Vars = { Bindings: AuthEnv; Variables: { user: ApiUser } }

export function apiKeyAuth(deps: AuthDeps) {
  return async (c: Context<Vars>, next: Next) => {
    const query = new URL(c.req.url).searchParams
    if (CREDENTIAL_QUERY.some((name) => query.has(name)))
      return c.json(errorBody('INVALID_ARGUMENT', 'API キーは query に付けず、Authorization: Bearer <API キー> の header で送ってください'), 400)
    const key = bearerToken(c.req.header('authorization'))
    if (!key)
      return c.json(errorBody('UNAUTHENTICATED', 'Authorization: Bearer <API キー> の header が要ります。キーは https://platform.fudoki.dev で発行できます'), 401, challenge(false))

    let verdict: Verdict
    try {
      verdict = key.length > MAX_KEY_LENGTH ? { kind: 'invalid' } : await verifyKey(deps, c.env, key)
    } catch (e) {
      if (!(e instanceof AuthUnavailable)) throw e
      return c.json(errorBody('UNAVAILABLE', 'API キーを確かめられませんでした。時間をおいて試してください'), 503, { 'Retry-After': '30' })
    }
    if (verdict.kind === 'invalid') return c.json(errorBody('UNAUTHENTICATED', 'API キーが無効です'), 401, challenge(true))
    c.set('user', { userId: verdict.userId, organizationId: verdict.organizationId })
    return next()
  }
}
