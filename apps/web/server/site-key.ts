import type { Context } from 'hono'
import type { Env } from './env'

const TURNSTILE_TEST_SITE_KEY = '1x00000000000000000000AA'

export function siteKey(c: Context): string {
  const { hostname } = new URL(c.req.url)
  return hostname === 'localhost' || hostname === '127.0.0.1' ? TURNSTILE_TEST_SITE_KEY : ((c.env as unknown as Env).TURNSTILE_SITE_KEY ?? '')
}
