import { expect, test } from 'bun:test'
import { cacheHeaders } from './cache-policy'

const html = (init: ResponseInit = {}) => new Response('<p>', { status: 200, ...init, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Vary': 'X-VoidPages, X-VoidPages-Version', ...init.headers } })
const cdn = (method: string, path: string, res: Response) => cacheHeaders(method, path, res).get('Cloudflare-CDN-Cache-Control')

test('表に載る頁の 200 の HTML だけを CDN に置き、Accept で分ける', () => {
  const headers = cacheHeaders('GET', '/tokyo/nakano/projects/abc', html({ headers: { 'Cache-Control': 'public, max-age=300' } }))
  expect(headers.get('Cloudflare-CDN-Cache-Control')).toBe('max-age=3600, stale-while-revalidate=86400')
  expect(headers.get('Cache-Control')).toBe('public, max-age=0, must-revalidate')
  expect(headers.get('Vary')).toBe('X-VoidPages, X-VoidPages-Version, Accept')
  for (const path of ['/', '/fiscal']) expect(cdn('GET', path, html())).toBe('max-age=3600, stale-while-revalidate=86400')
})

test('表に無い path・置けない応答は no-store にする', () => {
  for (const path of ['/404', '/api', '/api/jurisdictions/x']) expect(cdn('GET', path, html())).toBe('no-store')
  expect(cdn('GET', '/', html({ headers: { 'Set-Cookie': 'a=1' } }))).toBe('no-store')
  expect(cdn('GET', '/', html({ headers: { 'Cache-Control': 'no-store' } }))).toBe('no-store')
  expect(cdn('GET', '/', html({ status: 404 }))).toBe('no-store')
  expect(cdn('POST', '/', html())).toBe('no-store')
  const markdown = new Response('#', { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store', 'Vary': 'X-VoidPages, X-VoidPages-Version, Accept' } })
  const headers = cacheHeaders('GET', '/tokyo/nakano', markdown)
  expect(headers.get('Cloudflare-CDN-Cache-Control')).toBe('no-store')
  expect(headers.get('Cache-Control')).toBe('no-store')
})
