import prefectures from '../../../packages/jurisdictions/prefectures.json'

export type CacheRule = { path: string; fresh: number; stale: number }

const HOUR = 3600
const DAY = 86400

const rule = (path: string, fresh: number): CacheRule => ({ path, fresh, stale: DAY })

export const cachePolicy: CacheRule[] = [
  rule('/', HOUR),
  rule('/fiscal', HOUR),
  ...Object.values(prefectures.slugs).flatMap((slug) => [rule(`/${slug}`, HOUR), rule(`/${slug}/*`, HOUR)]),
  rule('/data/compare-map.json', HOUR),
  rule('/sitemap.xml', HOUR),
  rule('/sitemap-projects.xml', DAY),
  rule('/jurisdictions/*/sitemap.xml', DAY),
  rule('/jurisdictions/*/og.png', DAY),
  rule('/jurisdictions/*/receipt.png', DAY),
]

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const compiled = cachePolicy.map((r) => ({ rule: r, pattern: new RegExp(`^${r.path.split('*').map(escape).join('[\\s\\S]*')}$`) }))

const ruleFor = (path: string) => compiled.find((c) => c.pattern.test(path))?.rule

const PAGES_VARY = new Set(['x-voidpages', 'x-voidpages-version'])
const OPT_OUT = new Set(['private', 'no-store', 'no-cache'])
const list = (value: string | null) => (value ?? '').split(',').map((v) => v.trim().toLowerCase()).filter((v) => v !== '')

const shareable = (res: Response) =>
  res.status === 200 &&
  !res.headers.has('Set-Cookie') &&
  list(res.headers.get('Vary')).every((h) => PAGES_VARY.has(h)) &&
  !list(res.headers.get('Cache-Control')).some((d) => OPT_OUT.has(d.split('=', 1)[0]!.trim()))

export function cacheHeaders(method: string, path: string, res: Response): Headers {
  const headers = new Headers(res.headers)
  const r = method === 'GET' || method === 'HEAD' ? ruleFor(path) : undefined
  if (!r || !shareable(res)) {
    headers.set('Cloudflare-CDN-Cache-Control', 'no-store')
    return headers
  }
  headers.set('Cloudflare-CDN-Cache-Control', `max-age=${r.fresh}, stale-while-revalidate=${r.stale}`)
  headers.set('Cache-Control', 'public, max-age=0, must-revalidate')
  const vary = list(headers.get('Vary'))
  if ((headers.get('Content-Type')?.startsWith('text/html') || vary.includes('x-voidpages')) && !vary.includes('accept')) headers.append('Vary', 'Accept')
  return headers
}
