import type { Context, Next } from 'hono'
import { errorBody } from './shared/domain'

export const MAX_KEY_LENGTH = 512

const CREDENTIAL_QUERY = ['api_key', 'key', 'token', 'access_token']

export function credentialInQuery(c: Context): boolean {
  const query = new URL(c.req.url).searchParams
  return CREDENTIAL_QUERY.some((name) => query.has(name))
}

export function bearerToken(header: string | undefined): string | null {
  const m = /^Bearer +(\S+)$/i.exec(header ?? '')
  return m ? m[1]! : null
}

export const invalidKey = (c: Context) => c.json(errorBody('API_KEY_INVALID', 'API キーが無効です'), 401, { 'WWW-Authenticate': 'Bearer error="invalid_token"' })

export async function requireApiKey(c: Context<{ Variables: { apiKey: string } }>, next: Next) {
  if (credentialInQuery(c))
    return c.json(errorBody('API_KEY_IN_QUERY', 'API キーは query に付けず、Authorization: Bearer <API キー> の header で送ってください'), 400)
  const key = bearerToken(c.req.header('authorization'))
  if (!key)
    return c.json(errorBody('API_KEY_MISSING', 'Authorization: Bearer <API キー> の header が要ります。キーは https://platform.fudoki.dev で発行できます'), 401, { 'WWW-Authenticate': 'Bearer' })
  if (key.length > MAX_KEY_LENGTH) return invalidKey(c)
  c.set('apiKey', key)
  return next()
}
