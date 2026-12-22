import { defineMiddleware } from 'void'

export default defineMiddleware(async (c, next) => {
  if (!import.meta.env.DEV || c.req.method !== 'GET' || !/\.[^/]+$/.test(c.req.path)) return next()
  const file = await c.env.ASSETS.fetch(new Request(c.req.url, { headers: c.req.raw.headers }))
  return file.status === 404 ? next() : file
})
