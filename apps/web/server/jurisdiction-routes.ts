import { sitemapXml } from '../jurisdiction/html'
import { jurisdictionPath } from '../jurisdiction/path'
import type { MapEntry } from '../jurisdiction/index-table'
import { jurisdictionKind, type PageData } from '../jurisdiction/types'
import { assetPath, EMBLEMS } from '../jurisdiction/emblems'
import { clientIp, errorResponse, HttpError, rateLimit } from './http'
import { VIEW_RATE_LIMIT } from './limits'
import type { Env, Fetcher, RateLimiter } from './env'
import type { OgInput } from './og'
import type { ReceiptOgInput } from './og-receipt'
import { yearView } from '../jurisdiction/app/data'
import { perHeadParts } from '../kakeibo/per-head'
import { appYears, loadFieldSubjects, loadYearSnapshot } from './app-data'
import { loadCatalog, loadCatalogEntry, loadProjectIdsByDetail, loadSettlementSummary, type CatalogEntry } from './jurisdiction'
import { idOf, parentOf } from '../../../packages/fiscal/names'
import { apiCall, FudokiApiError } from './fudoki-api'
import { TAB_SLUGS } from '../jurisdiction/types'

const CATALOG_REUSE_MS = 60_000
const catalogMemo = new WeakMap<Env, { at: number; p: Promise<CatalogEntry[]> }>()
export const catalog = (env: Env) => {
  const hit = catalogMemo.get(env)
  if (hit && Date.now() - hit.at < CATALOG_REUSE_MS) return hit.p
  const p = loadCatalog(env)
  catalogMemo.set(env, { at: Date.now(), p })
  p.catch(() => catalogMemo.get(env)?.p === p && catalogMemo.delete(env))
  return p
}

export async function homeEntries(env: Env): Promise<MapEntry[]> {
  return (await catalog(env))
    .filter((e) => e.settlementYears.length > 0)
    .map(toMapEntry)
}

export const pageYearsOf = (e: CatalogEntry): number[] => appYears(e).map((y) => y.year)

export async function ogInput(env: Env, code: string, assets: Fetcher): Promise<OgInput | null> {
  const emblem = EMBLEMS[code]
  if (!emblem) return null
  const entry = await loadCatalogEntry(env, code)
  const latest = entry?.settlementYears.at(-1)
  const summary = entry && latest !== undefined ? await loadSettlementSummary(env, code, latest) : null
  const areas = summary?.areas.map((a) => ({ name: a.name, yen: a.yen })) ?? []
  if (!entry || !summary || areas.length === 0) return null
  const asset = async (path: string) => {
    const r = await assets.fetch(new Request(`https://fudoki.dev${path}`))
    if (!r.ok) throw new Error(`${path} が読めません（${r.status}）`)
    return r.text()
  }
  const [emblemSvg, logoSvg] = await Promise.all([asset(assetPath(code, 'emblem.svg')), asset('/logo.svg')])
  return {
    name: entry.name,
    prefecture: code.slice(2, 5) === '000' ? null : entry.prefecture,
    year: summary.year,
    total: summary.yen,
    areas,
    emblemSvg,
    logoSvg,
    ...(emblem.author ? { credit: `紋章の SVG 化: ${emblem.author} / ${emblem.license}` } : {}),
  }
}

export async function receiptOgInput(env: Env, code: string, year?: number): Promise<ReceiptOgInput | null> {
  const entry = await loadCatalogEntry(env, code)
  if (!entry) return null
  const y = year ?? appYears(entry)[0]?.year
  if (y === undefined || !appYears(entry).some((x) => x.year === y)) return null
  const d = await loadYearSnapshot(env, entry, y)
  if (!d.pop || !d.years[String(y)]) return null
  const v = yearView(d)
  const { sum, parts } = perHeadParts(v.fields, v.total, d.pop)
  return { name: entry.name, year: y, settled: v.word === '決算', total: v.total, perHead: sum, rows: v.fields.map((f, i) => ({ name: f.name, yen: parts[i]! })) }
}

export async function sitemapResponse(env: Env): Promise<Response> {
  try {
    return new Response(sitemapXml(await catalog(env), pageYearsOf), { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=300' } })
  } catch {
    return new Response(sitemapXml([]), { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
}

const PROJECT_SITEMAP_SIZE = 1000
const XML_HEADERS = { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' }
const xmlEscape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export async function projectSitemapIndexResponse(env: Env): Promise<Response> {
  try {
    const entries = (await catalog(env)).filter((e) => e.settlementYears.length > 0)
    const body = entries.map((e) => `<sitemap><loc>https://fudoki.dev/jurisdictions/${e.code}/sitemap.xml</loc></sitemap>`).join('')
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</sitemapindex>\n`, { headers: XML_HEADERS })
  } catch {
    return new Response('風土記の API に繋がりませんでした\n', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
}

export async function projectSitemapResponse(env: Env, code: string): Promise<Response> {
  try {
    const entry = await loadCatalogEntry(env, code)
    const latest = entry && entry.settlementYears.length > 0 ? appYears(entry)[0] : undefined
    if (!entry || !latest) return new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' } })
    const r = await apiCall(env)('search_project_years', {
      parent: `jurisdictions/${code}/projects/-`,
      fiscal_year: { min: latest.year, max: latest.year },
      order_by: [{ column: latest.kind === 'initial' ? 'budget_yen' : 'settled_yen', desc: true }],
      page_size: PROJECT_SITEMAP_SIZE,
    })
    const base = `https://fudoki.dev${jurisdictionPath(code)}/${TAB_SLUGS.projects}/`
    const ids = [...new Set(r.project_years.map((y) => idOf(parentOf(y.name))))]
    const body = ids.map((id) => `<url><loc>${xmlEscape(base + encodeURIComponent(id))}</loc></url>`).join('')
    return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${body}</urlset>\n`, { headers: XML_HEADERS })
  } catch {
    return new Response('風土記の API に繋がりませんでした\n', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })
  }
}

const TOWN_PAGE = 10
const QUERY_MAX = 50
const CURSOR_MAX = 512
const BROWSER_CACHE = 'public, max-age=300'

const toMapEntry = (e: CatalogEntry): MapEntry => ({ code: e.code, name: e.name, prefecture: e.prefecture, kind: jurisdictionKind(e.code, e.name), path: jurisdictionPath(e.code) })

function matchByName(entries: CatalogEntry[], q: string): CatalogEntry[] {
  const name = q.normalize('NFKC')
  const hit = name ? entries.filter((e) => e.name.includes(name) || e.prefecture.startsWith(name)) : entries
  return hit.map((e) => ({ e, head: !name || e.name.startsWith(name) ? 0 : 1 })).sort((a, b) => a.head - b.head || a.e.code.localeCompare(b.e.code)).map((x) => x.e)
}

export async function jurisdictionSearchResponse(env: Env, request: Request): Promise<Response> {
  try {
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    const params = new URL(request.url).searchParams
    const code = params.get('code')
    const q = (params.get('name') ?? '').trim()
    const cursor = params.get('cursor') ?? undefined
    if ((code !== null && !/^\d{6}$/.test(code)) || (code === null && !params.has('name')) || q.length > QUERY_MAX || (cursor !== undefined && (cursor.length > CURSOR_MAX || !/^[A-Za-z0-9_-]+$/.test(cursor)))) throw new HttpError(400, 'INVALID_ARGUMENT', '自治体コード・探す語・続きの印の形が違います')
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': BROWSER_CACHE } })
    const shown = (e: CatalogEntry) => e.settlementYears.length > 0
    if (code !== null) {
      const entry = await loadCatalogEntry(env, code)
      return json(entry && shown(entry) ? [toMapEntry(entry)] : [])
    }
    if (cursor !== undefined && !/^\d+$/.test(cursor)) throw new HttpError(400, 'INVALID_ARGUMENT', '続きの印が古いか、形が違います')
    const start = cursor === undefined ? 0 : Number(cursor)
    const hits = matchByName((await catalog(env)).filter(shown), q)
    const end = start + TOWN_PAGE
    return json({ entries: hits.slice(start, end).map(toMapEntry), next: end < hits.length ? String(end) : null })
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}

export async function jurisdictionSnapshotResponse(env: Env, request: Request, code: string): Promise<Response> {
  try {
    const yearParam = new URL(request.url).searchParams.get('year') ?? undefined
    if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'INVALID_ARGUMENT', '自治体コードの形が違います')
    if (yearParam !== undefined && !/^\d{4}$/.test(yearParam)) throw new HttpError(400, 'INVALID_ARGUMENT', '年度の形が違います')
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    const entry = await loadCatalogEntry(env, code)
    if (!entry) throw new HttpError(404, 'NOT_FOUND', 'この自治体は収録されていません')
    const year = yearParam === undefined ? appYears(entry)[0]?.year : Number(yearParam)
    if (year === undefined || !appYears(entry).some((y) => y.year === year)) throw new HttpError(404, 'NOT_FOUND', 'この年度は頁にありません')
    return new Response(JSON.stringify(await loadYearSnapshot(env, entry, year)), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': BROWSER_CACHE } })
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}

export async function fieldSubjectsResponse(env: Env, request: Request, code: string, yearText: string): Promise<Response> {
  try {
    const kind = new URL(request.url).searchParams.get('kind')
    if (!/^\d{6}$/.test(code) || !/^\d{4}$/.test(yearText) || (kind !== 'initial' && kind !== 'settlement')) throw new HttpError(400, 'INVALID_ARGUMENT', '自治体コード・年度・資料の形が違います')
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    return new Response(JSON.stringify(await loadFieldSubjects(env, code, Number(yearText), kind)), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': BROWSER_CACHE } })
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}

const MAX_PROJECT_LINKS = 100

export async function projectLinksResponse(env: Env, request: Request, code: string, yearText: string): Promise<Response> {
  try {
    const params = new URL(request.url).searchParams
    const kind = params.get('kind')
    const ids = [...new Set(params.getAll('detail'))]
    if (!/^\d{6}$/.test(code) || !/^\d{4}$/.test(yearText) || (kind !== 'initial' && kind !== 'settlement')) throw new HttpError(400, 'INVALID_ARGUMENT', '自治体コード・年度・資料の形が違います')
    if (!ids.length || ids.length > MAX_PROJECT_LINKS || ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id))) throw new HttpError(400, 'INVALID_ARGUMENT', `内訳の ID は 1〜${MAX_PROJECT_LINKS} 件の UUID で渡してください`)
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    return new Response(JSON.stringify(await loadProjectIdsByDetail(env, code, Number(yearText), kind, ids)), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': BROWSER_CACHE } })
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}
