import { HTTPException } from 'hono/http-exception'
import { defer } from 'void'
import type { Context } from 'hono'
import { emptyHead, financeHead, pageHead, questionsHead, type Head } from '../../jurisdiction/html'
import { appPageYears, hasDocument, TAB_SLUGS, type Headline, type PageData, type PageFlow, type YearTab } from '../../jurisdiction/types'
import { DOMAIN_FRAMES, OTHER_FRAME } from '../../jurisdiction/domains'
import { PREFECTURE_MAPS } from '../../jurisdiction/map.generated'
import { codeOfPath, jurisdictionPath } from '../../jurisdiction/path'
import { assetPath, EMBLEMS, emblemOf, prefectureCodeOf } from '../../jurisdiction/emblems'
import { VISIONS } from '../../jurisdiction/visions'
import type { Env } from '../../server/env'
import type { CatalogEntry } from '../../server/jurisdiction'
import { ACCOUNT, loadCatalogEntry, loadPrefectureJurisdictions, loadFlowParts, loadMokuBreakdowns, loadRevenueFlow, loadRevenueSetsuByMoku, loadSettlementSummary, pageBase } from '../../server/jurisdiction'
import { loadYearSnapshot } from '../../server/app-data'
import type { Snapshot } from '../../jurisdiction/app/data'
import type { FinanceProps } from '../../jurisdiction/finance/page'
import type { HubProps } from '../../jurisdiction/hub/page'
import type { MoneyProps } from '../../jurisdiction/money/page'
import type { ProjectsProps } from '../../jurisdiction/projects/page'
import { siteKey } from '../../server/site-key'
import { loadLocalFinance } from '../../server/local-finance'
import { loadRevenue } from '../../server/revenue'
import { loadQuestions } from '../../jurisdiction/questions'

export const notFound = () => new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' } })
export const unavailable = () => new Response('風土記の API に繋がりませんでした。少し待ってからもう一度開いてください。\n', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

export const YEAR_SEGMENT = /^\d{4}$/

export const PAGE_CACHE = 'public, max-age=300'

export type EmptyProps = { kind: 'empty'; entry: CatalogEntry; neighbors: PageData['neighbors'] }

const fail = (status: 404 | 502) => new HTTPException(status, { res: status === 404 ? notFound() : unavailable() })
const moved = (location: string) => new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: location } }) })

export type Place = { path: string; year?: string }

export function placeOf(c: Context): Place {
  const [prefecture, name, year] = (['prefecture', 'name', 'year'] as const).map((k) => c.req.param(k) as string | undefined)
  if (name === undefined || !YEAR_SEGMENT.test(name)) return { path: name === undefined ? `/${prefecture}` : `/${prefecture}/${name}`, ...(year === undefined ? {} : { year }) }
  if (year !== undefined) throw fail(404)
  return { path: `/${prefecture}`, year: name }
}

export const townPlace = (c: Context): string => {
  const place = placeOf(c)
  if (place.year !== undefined) throw fail(404)
  return place.path
}

async function townOf(c: Context, path: string): Promise<JurisdictionView> {
  let view: JurisdictionView | null
  try {
    view = await resolveJurisdiction(c.env as unknown as Env, path)
  } catch {
    throw fail(502)
  }
  if (!view) throw fail(404)
  c.header('Cache-Control', PAGE_CACHE)
  return view
}

async function pageOf(c: Context, path: string): Promise<PageData> {
  const view = await townOf(c, path)
  if (view.kind !== 'page') throw fail(404)
  return view.data
}

const accountOf = (c: Context) => new URL(c.req.url).searchParams.get('account') || ACCOUNT

function generalOnly(c: Context) {
  if (accountOf(c) !== ACCOUNT) throw fail(404)
}

function yearIn(data: PageData, segment: string | undefined): number {
  const year = Number(segment)
  if (segment === undefined || !YEAR_SEGMENT.test(segment) || !appPageYears(data).includes(year)) throw fail(404)
  return year
}

export async function hubProps(c: Context, path: string): Promise<HubProps | EmptyProps> {
  const view = await townOf(c, path)
  generalOnly(c)
  if (view.kind !== 'page') return view
  const questions = appPageYears(view.data).length ? await loadQuestions(view.data.code) : undefined
  return { data: view.data, ...(questions ? { questions } : {}), sitekey: siteKey(c) }
}

export async function financeProps(c: Context, path: string): Promise<FinanceProps | EmptyProps> {
  const view = await townOf(c, path)
  generalOnly(c)
  if (view.kind !== 'page') return view
  const year = appPageYears(view.data)[0]
  if (year === undefined) throw fail(404)
  return { data: view.data, year, sitekey: siteKey(c) }
}

const FIELD_IDS = new Set([...DOMAIN_FRAMES, OTHER_FRAME].map((f) => f.id))

export async function toLatest(c: Context, path: string, tab: YearTab, query = ''): Promise<never> {
  const data = await pageOf(c, path)
  const years = appPageYears(data)
  const doc = tab === 'money' ? 'initial' : tab === 'settled' ? 'settlement' : undefined
  const latest = (doc ? years.find((y) => hasDocument(data, y, doc)) : undefined) ?? years[0]
  if (latest === undefined) throw fail(404)
  throw moved(`${path}/${latest}/${TAB_SLUGS[tab]}${query}`)
}

export async function toField(c: Context, place: Place, field: string): Promise<never> {
  if (!FIELD_IDS.has(field)) throw fail(404)
  const query = `?field=${field}`
  if (place.year === undefined) return toLatest(c, place.path, 'projects', query)
  throw moved(`${place.path}/${place.year}/${TAB_SLUGS.projects}${query}`)
}

export async function toYear(c: Context, place: Place): Promise<never> {
  const segment = place.year ?? ''
  if (!YEAR_SEGMENT.test(segment)) throw fail(404)
  const view = await townOf(c, place.path)
  const initial = view.kind === 'page' && hasDocument(view.data, Number(segment), 'initial')
  throw moved(`${place.path}/${segment}/${initial ? TAB_SLUGS.money : TAB_SLUGS.settled}`)
}

const SNAPSHOT_WAIT_MS = 3000
const FLOW_WAIT_MS = 6000

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('deadline')), ms)))
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

const settledSummaryOf = (env: Env, data: PageData, year: number, initial: boolean) => {
  const latest = data.settlementYears.at(-1)
  return year === appPageYears(data)[0] && latest !== undefined && (latest !== year || initial) ? within(loadSettlementSummary(env, data.code, latest), SNAPSHOT_WAIT_MS).catch(() => undefined) : undefined
}

function headlineOf(data: PageData, year: number, summary: Headline['settlement'] | undefined, snapshot: Snapshot | undefined): Headline | undefined {
  if (year !== appPageYears(data)[0]) return undefined
  const opened = snapshot?.years[String(year)]
  return {
    ...(summary ? { settlement: summary } : opened && opened.kind === 'settlement' ? { settlement: { year, yen: opened.total, areas: areasOfFields(opened.fields) } } : {}),
    ...(opened && opened.kind === 'initial' && opened.total > 0 ? { budget: { year, yen: opened.total } } : {}),
  }
}

const withExtras = (data: PageData, headline: Headline | undefined, revenue?: PageData['revenue']): PageData => (headline || revenue ? { ...data, ...(headline ? { headline } : {}), ...(revenue ? { revenue } : {}) } : data)

export async function moneyProps(c: Context, place: Place, phase: 'initial' | 'settlement'): Promise<MoneyProps> {
  const data = await pageOf(c, place.path)
  const year = yearIn(data, place.year)
  const env = c.env as unknown as Env
  const entry = ENTRY_OF.get(data)
  const shown = hasDocument(data, year, phase) ? phase : undefined
  const account = accountOf(c)
  if (account !== ACCOUNT && (!shown || (entry && !entry.accounts?.[shown]?.[String(year)]?.includes(account)))) throw fail(404)
  const [snapshot, expenditureFlow, revenueFlow, summary, revenue] = await Promise.all([
    entry ? within(loadYearSnapshot(env, entry, year, { tab: phase === 'initial' ? 'money' : 'settled' }), SNAPSHOT_WAIT_MS).catch(() => undefined) : undefined,
    entry && shown ? within(loadFlowParts(env, entry.code, year, 'moku', shown, account), FLOW_WAIT_MS)
      .then(({ drills, loose }): PageFlow | undefined => (drills.length ? { year, phase: shown, account, drills, loose } : undefined))
      .catch(() => undefined) : undefined,
    entry && shown && account === ACCOUNT ? within(loadRevenueFlow(env, entry.code, year, shown), FLOW_WAIT_MS).catch(() => []) : [],
    settledSummaryOf(env, data, year, shown === 'initial'),
    entry && shown ? loadRevenue(env, entry.code) : undefined,
  ])
  const flow = expenditureFlow && revenueFlow.length ? { ...expenditureFlow, revenue: revenueFlow } : expenditureFlow
  if (!snapshot || (shown && !flow)) c.header('Cache-Control', 'no-store')
  const mokuIdsOf = (drills: PageFlow['drills']) => drills.flatMap((k) => k.kou.flatMap((o) => o.moku.map((m) => m.id)))
  const mokuIds = flow ? [...mokuIdsOf(flow.drills), ...flow.loose.map((m) => m.id)] : []
  const revenueMokuIds = flow?.revenue ? mokuIdsOf(flow.revenue) : []
  const setsu = entry && flow && shown
    ? defer(async () => {
        const [expenditure, revenue] = await Promise.all([
          loadMokuBreakdowns(env, entry.code, year, mokuIds, shown, account),
          revenueMokuIds.length ? loadRevenueSetsuByMoku(env, entry.code, year, revenueMokuIds, shown).catch(() => new Map()) : new Map(),
        ])
        return { setsu: Object.fromEntries([...expenditure.setsu, ...revenue]), projects: Object.fromEntries(expenditure.projects) }
      })
    : undefined
  return { data: withExtras(data, headlineOf(data, year, summary, snapshot), revenue), year, phase, ...(snapshot ? { snapshot } : {}), ...(flow ? { flow } : {}), ...(setsu ? { setsu } : {}), sitekey: siteKey(c) }
}

export async function projectsProps(c: Context, place: Place): Promise<ProjectsProps> {
  const data = await pageOf(c, place.path)
  const year = yearIn(data, place.year)
  generalOnly(c)
  const env = c.env as unknown as Env
  const entry = ENTRY_OF.get(data)
  const [snapshot, summary] = await Promise.all([
    entry ? within(loadYearSnapshot(env, entry, year, { tab: 'projects' }), SNAPSHOT_WAIT_MS).catch(() => undefined) : undefined,
    settledSummaryOf(env, data, year, false),
  ])
  if (!snapshot) c.header('Cache-Control', 'no-store')
  return { data: withExtras(data, headlineOf(data, year, summary, snapshot)), year, ...(snapshot ? { snapshot } : {}), sitekey: siteKey(c) }
}

const areasOfFields = (fields: Record<string, number>) =>
  [...DOMAIN_FRAMES, OTHER_FRAME]
    .map((f) => ({ name: f.name, yen: fields[f.id] ?? 0, other: f.id === OTHER_FRAME.id }))
    .filter((a) => a.yen > 0)
    .sort((a, b) => Number(a.other) - Number(b.other) || b.yen - a.yen)

export const hubHead = (p: HubProps | EmptyProps): Head => ('kind' in p ? emptyHead(p.entry) : questionsHead(p.data))
export const financeHeadOf = (p: FinanceProps | EmptyProps): Head => ('kind' in p ? emptyHead(p.entry) : financeHead(p.data))

export function yearHeadOf(p: { data: PageData; year: number; snapshot?: Snapshot }, tab: YearTab): Head {
  const opened = p.snapshot?.years[String(p.year)]
  return pageHead(p.data, p.year, { tab }, opened ? { year: p.year, kind: opened.kind, yen: opened.total, originTitle: opened.originTitle, areas: areasOfFields(opened.fields) } : undefined)
}

const NEARBY_COUNT = 3

function nearby<T extends { code: string }>(entry: CatalogEntry, candidates: T[]): T[] {
  const tiles = new Map<string, { col: number; row: number }>(PREFECTURE_MAPS.flatMap((m) => m.tiles.map((t) => [t.code, t] as const)))
  const here = tiles.get(entry.code)
  const distance = (e: T) => {
    const t = tiles.get(e.code)
    return here && t ? Math.hypot(t.col - here.col, t.row - here.row) : 1e3 + Math.abs(Number(e.code) - Number(entry.code))
  }
  return candidates.map((e) => ({ e, d: distance(e) })).sort((a, b) => a.d - b.d || a.e.code.localeCompare(b.e.code)).slice(0, NEARBY_COUNT).map((x) => x.e)
}

export type JurisdictionView = { kind: 'page'; data: PageData } | { kind: 'empty'; entry: CatalogEntry; neighbors: PageData['neighbors'] }

export async function resolveJurisdiction(env: Env, path: string): Promise<JurisdictionView | null> {
  const code = codeOfPath(path)
  if (!code) return null
  const prefectureCode = prefectureCodeOf(code)
  const [entry, entries, finance] = await Promise.all([loadCatalogEntry(env, code), loadPrefectureJurisdictions(env, code.slice(0, 2)), loadLocalFinance(env, code)])
  if (!entry) return null
  const prefecturePath = entry.code !== prefectureCode ? jurisdictionPath(prefectureCode) : null
  const samePrefecture = entries.filter((e) => e.code !== entry.code && e.code !== prefectureCode)
  const neighbors = nearby(entry, samePrefecture)
    .map((e) => ({ code: e.code, name: e.name, path: jurisdictionPath(e.code), ...(EMBLEMS[e.code] ? { logo: assetPath(e.code, 'emblem.svg') } : {}) }))
  const data = pageBase(entry)
  if (!data) return { kind: 'empty', entry, neighbors }
  const page: PageData = { ...data, prefecturePath, ...(prefecturePath && EMBLEMS[prefectureCode] ? { prefectureLogo: assetPath(prefectureCode, 'emblem.svg') } : {}), emblem: emblemOf(entry.code), neighbors, vision: VISIONS[entry.code] ?? null, finance }
  ENTRY_OF.set(page, entry)
  return { kind: 'page', data: page }
}

const ENTRY_OF = new WeakMap<PageData, CatalogEntry>()
