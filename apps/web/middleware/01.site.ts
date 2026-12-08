import { defineMiddleware } from 'void'
import type { Context } from 'hono'
import { PAGE_CSP } from '../server/csp'
import { DISCOVERY_LINK, htmlToMarkdown, wantsMarkdown } from '../server/agent-discovery'
import { DEFAULT_THEME, themeColorMeta } from '../nav/theme'
import { ZARAZ_HOST, ZARAZ_SCRIPT } from '../server/zaraz'

const wantsNotFoundPage = (c: Context) => {
  const path = c.req.path
  return (c.req.method === 'GET' || c.req.method === 'HEAD') && !c.req.header('X-VoidPages') && (c.req.header('Accept') ?? '').includes('text/html') && path !== '/api' && !path.startsWith('/api/') && !/\.[^/]*$/.test(path)
}

export default defineMiddleware(async (c, next) => {
  await next()
  if (!c.isRewritten()) {
    if (c.res.status === 404 && wantsNotFoundPage(c)) {
      const page = await c.rewrite('/404')
      c.res = new Response(page.body, { status: 404, headers: page.headers })
      return
    }
    if (c.req.path === '/404') c.res = new Response(c.res.body, { status: 404, headers: c.res.headers })
  }
  if (!c.res.headers.get('Content-Type')?.startsWith('text/html')) return
  c.res.headers.append('Link', DISCOVERY_LINK)
  if (c.res.status === 200 && wantsMarkdown(c.req.header('Accept'))) {
    const markdown = await htmlToMarkdown(c.env.AI, await c.res.clone().text(), c.req.url)
    if (markdown !== undefined) {
      const headers = new Headers(c.res.headers)
      headers.set('Content-Type', 'text/markdown; charset=utf-8')
      headers.delete('Content-Length')
      headers.set('x-revalidate', '0')
      headers.set('Cache-Control', 'no-store')
      headers.append('Vary', 'Accept')
      c.res = new Response(markdown, { status: 200, headers })
      return
    }
  }
  if (!c.res.headers.has('Content-Security-Policy')) c.res.headers.set('Content-Security-Policy', PAGE_CSP)
  const analytics = new URL(c.req.url).hostname === ZARAZ_HOST ? `\n${ZARAZ_SCRIPT}` : ''
  c.res = new HTMLRewriter().on('head', { element: (e) => void e.append(`${themeColorMeta(DEFAULT_THEME)}${analytics}`, { html: true }) }).transform(c.res)
})
