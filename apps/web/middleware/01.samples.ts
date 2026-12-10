import { defineMiddleware } from 'void'
import type { Env } from '../server/env'

const PREFIXES = ['/spending', '/compare', '/samples']

export default defineMiddleware(async (c, next) => {
  const path = c.req.path
  if (!PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return next()
  const samples = (c.env as unknown as Env).SAMPLES
  if (!samples) return next()
  return samples.fetch(c.req.raw)
})
