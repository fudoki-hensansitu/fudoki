import { defineMiddleware } from 'void'
import { movedTo } from '../server/moved'
import type { Env } from '../server/env'

export default defineMiddleware(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') return next()
  const to = await movedTo(c.env as unknown as Env, new URL(c.req.url))
  return to ? c.redirect(to, 302) : next()
})
