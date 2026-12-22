import { defineMiddleware } from 'void'

export default defineMiddleware(async (c, next) =>
  c.req.path === '/api' && (c.req.method === 'GET' || c.req.method === 'HEAD') ? c.redirect('/', 302) : next(),
)
