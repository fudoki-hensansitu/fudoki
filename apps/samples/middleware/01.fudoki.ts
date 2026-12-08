import { defineMiddleware } from 'void'
import { fudokiFetch, relayed, type Env } from '../server/fudoki'

const GSI_GEOCODER = 'https://mreversegeocoder.gsi.go.jp'
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  `connect-src 'self' ${GSI_GEOCODER}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export default defineMiddleware(async (c, next) => {
  const path = c.req.path
  if ((c.req.method === 'GET' || c.req.method === 'HEAD') && relayed(path)) {
    const r = await fudokiFetch(c.env as unknown as Env, c.req.raw.headers, `${path}${new URL(c.req.url).search}`)
    const headers = new Headers(r.headers)
    headers.delete('set-cookie')
    return new Response(r.body, { status: r.status, headers })
  }
  await next()
  if (c.res.headers.get('Content-Type')?.startsWith('text/html') && !c.res.headers.has('Content-Security-Policy')) c.res.headers.set('Content-Security-Policy', CSP)
})
