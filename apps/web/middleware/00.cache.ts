import { defineMiddleware } from 'void'
import { cacheHeaders } from '../server/cache-policy'

export default defineMiddleware(async (c, next) => {
  await next()
  const res = c.res
  const headers = cacheHeaders(c.req.method, c.req.path, res)
  c.res = undefined
  c.res = new Response(res.body, { status: res.status, statusText: res.statusText, headers })
})
