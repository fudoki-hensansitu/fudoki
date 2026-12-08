import type { Context } from 'hono'
import { handleChat } from './chat'
import type { Env, RateLimiter } from './env'
import { clientIp, errorResponse, HttpError, json, rateLimit, readJson, waitUntil } from './http'
import { CHAT_RATE_LIMIT, MAX_CHAT_BODY_BYTES } from './limits'
import { logError } from './log'
import { issueSession, verifySession, verifyTurnstile } from './session'

export type ApiRequest = { env: Env; request: Request; ip: string; sessionId: string; body: unknown; defer: (p: Promise<unknown>) => void }

interface Policy {
  session: boolean
  rate: { binding: 'CHAT_RATE_LIMIT'; period: number }
  maxBytes: number
}

const POLICIES = {
  '/api/sessions': { session: false, rate: { binding: 'CHAT_RATE_LIMIT', period: CHAT_RATE_LIMIT.period }, maxBytes: 4096 },
  '/api/chat': { session: true, rate: { binding: 'CHAT_RATE_LIMIT', period: CHAT_RATE_LIMIT.period }, maxBytes: MAX_CHAT_BODY_BYTES },
} as const satisfies Record<string, Policy>

export type ApiPath = keyof typeof POLICIES

const HANDLERS: Record<ApiPath, (r: ApiRequest) => Promise<Response>> = {
  '/api/sessions': async (r) => {
    const body = r.body as { turnstileToken?: unknown } | null
    await verifyTurnstile(r.env.TURNSTILE_SECRET_KEY, body?.turnstileToken, r.ip, new URL(r.request.url).hostname)
    return json(await issueSession(r.env.TURNSTILE_SECRET_KEY!), 201)
  },
  '/api/chat': handleChat,
}

export async function handleApi(path: ApiPath, c: Context): Promise<Response> {
  const request = c.req.raw
  const env = c.env as Env
  try {
    if (request.method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'POST だけを受け付けます')
    const origin = request.headers.get('Origin')
    if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'PERMISSION_DENIED', '別のサイトからは使えません')
    const policy: Policy = POLICIES[path]
    const ip = clientIp(request)
    const sessionId = policy.session ? await verifySession(env.TURNSTILE_SECRET_KEY, request.headers.get('Authorization')) : ''
    await rateLimit(env[policy.rate.binding] as RateLimiter | undefined, ip, policy.rate.period)
    const body = await readJson(request, policy.maxBytes)
    return await HANDLERS[path]({ env, request, ip, sessionId, body, defer: (p) => waitUntil(c, p) })
  } catch (e) {
    if (e instanceof HttpError) {
      const res = errorResponse(e)
      if (e.status === 405) res.headers.set('Allow', 'POST')
      return res
    }
    logError(e)
    return errorResponse(new HttpError(500, 'INTERNAL', '内部エラー'))
  }
}
