import { HTTPException } from 'hono/http-exception'
import { defer } from 'void'
import type { Context } from 'hono'
import { emptyHead, financeHead, pageHead, questionsHead, projectFallbackHead, projectHead, type Head } from '../../jurisdiction/html'
import { appPageYears, FINANCE_SLUG, hasDocument, TAB_SLUGS, tabOfSlug, type Headline, type PageData, type PageFlow, type PageTab } from '../../jurisdiction/types'
import { DOMAIN_FRAMES, OTHER_FRAME } from '../../jurisdiction/domains'
import { PREFECTURE_MAPS } from '../../jurisdiction/map.generated'
import { codeOfPath, jurisdictionPath } from '../../jurisdiction/path'
import { assetPath, EMBLEMS, emblemOf, prefectureCodeOf } from '../../jurisdiction/emblems'
import { VISIONS } from '../../jurisdiction/visions'
import type { Env } from '../../server/env'
import type { CatalogEntry } from '../../server/jurisdiction'
import { ACCOUNT, loadCatalogEntry, loadPrefectureJurisdictions, loadFlowParts, loadMokuBreakdowns, loadRevenueFlow, loadRevenueSetsuByMoku, loadSettlementSummary, pageBase } from '../../server/jurisdiction'
import { appYears, loadYearSnapshot } from '../../server/app-data'
import type { Snapshot } from '../../jurisdiction/app/data'
import type { MokuBreakdowns } from '../../jurisdiction/types'
import { siteKey } from '../../server/site-key'
import { loadLocalFinance } from '../../server/local-finance'
import { loadRevenue } from '../../server/revenue'
import { readProjectFull, type ProjectFull } from '../../jurisdiction/app/api'
import { apiCall, FudokiApiError } from '../../server/fudoki-api'
import { loadQuestions } from '../../jurisdiction/questions'
import type { QuestionFeed } from '../../jurisdiction/questions/types'

export const notFound = () => new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' } })
export const unavailable = () => new Response('風土記の API に繋がりませんでした。少し待ってからもう一度開いてください。\n', { status: 502, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } })

export type JurisdictionProps = JurisdictionView & {
  sitekey: string
  year?: number
  project?: string
  projectFull?: ProjectFull
  tab?: PageTab
  snapshot?: Snapshot
  flow?: PageFlow
  setsu?: Promise<MokuBreakdowns>
  questions?: QuestionFeed
}

export const YEAR_SEGMENT = /^\d{4}$/

export const PAGE_CACHE = 'public, max-age=300'

export async function jurisdictionProps(c: Context, path: string, yearSegment?: string): Promise<JurisdictionProps> {
  const env = c.env as unknown as Env
  let view: JurisdictionView | null
  try {
    view = await resolveJurisdiction(env, path)
  } catch {
    throw new HTTPException(502, { res: unavailable() })
  }
  if (!view) throw new HTTPException(404, { res: notFound() })
  c.header('Cache-Control', PAGE_CACHE)
  if (yearSegment === undefined) return { ...view, sitekey: siteKey(c) }
  const years = view.kind === 'page' ? appPageYears(view.data) : []
  const year = Number(yearSegment)
  if (!YEAR_SEGMENT.test(yearSegment) || !years.includes(year)) throw new HTTPException(404, { res: notFound() })
  return { ...view, sitekey: siteKey(c), year }
}

const FIELD_IDS = new Set([...DOMAIN_FRAMES, OTHER_FRAME].map((f) => f.id))

async function toLatestYear(c: Context, path: string, sub: string, tab?: PageTab): Promise<never> {
  const props = await jurisdictionProps(c, path)
  const years = props.kind === 'page' ? appPageYears(props.data) : []
  const doc = tab === 'money' ? 'initial' : tab === 'settled' ? 'settlement' : undefined
  const latest = (doc && props.kind === 'page' ? years.find((y) => hasDocument(props.data, y, doc)) : undefined) ?? years[0]
  if (latest === undefined) throw new HTTPException(404, { res: notFound() })
  throw new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: `${path}/${latest}${sub}` } }) })
}

export async function fieldProps(c: Context, path: string, field: string, yearSegment?: string): Promise<never> {
  if (!FIELD_IDS.has(field)) throw new HTTPException(404, { res: notFound() })
  const sub = `/${TAB_SLUGS.projects}?field=${field}`
  if (yearSegment === undefined) return toLatestYear(c, path, sub)
  throw new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: `${path}/${yearSegment}${sub}` } }) })
}

async function toYearMoney(c: Context, path: string, yearSegment: string): Promise<never> {
  const props = await jurisdictionProps(c, path)
  const initial = props.kind === 'page' && YEAR_SEGMENT.test(yearSegment) && hasDocument(props.data, Number(yearSegment), 'initial')
  throw new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: `${path}/${yearSegment}/${initial ? TAB_SLUGS.money : TAB_SLUGS.settled}` } }) })
}

async function entryProps(c: Context, path: string): Promise<JurisdictionProps> {
  const props = await jurisdictionProps(c, path)
  if (props.kind !== 'page') return props
  const years = appPageYears(props.data)
  const initial = years.find((y) => hasDocument(props.data, y, 'initial'))
  const year = initial ?? years.find((y) => hasDocument(props.data, y, 'settlement')) ?? years[0]
  if (year === undefined) return props
  const questions = await loadQuestions(props.data.code)
  return { ...props, year, tab: 'questions', questions }
}

const PROJECT_SEGMENT = /^[\w:.-]{1,160}$/

export async function projectProps(c: Context, path: string, segment: string): Promise<JurisdictionProps> {
  let project: string
  try {
    project = decodeURIComponent(segment)
  } catch {
    throw new HTTPException(404, { res: notFound() })
  }
  if (!PROJECT_SEGMENT.test(project)) throw new HTTPException(404, { res: notFound() })
  const env = c.env as unknown as Env
  const [props, projectFull] = await Promise.all([
    jurisdictionProps(c, path),
    within(readProjectFull(apiCall(env), project), SNAPSHOT_WAIT_MS).catch((e: unknown) => {
      if (e instanceof FudokiApiError && (e.status === 404 || e.status === 400)) throw new HTTPException(404, { res: notFound() })
      return undefined
    }),
  ])
  if (projectFull && props.kind === 'page' && projectFull.code !== props.data.code)
    throw new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: `${jurisdictionPath(projectFull.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(project)}` } }) })
  if (!projectFull) {
    c.header('x-revalidate', '0')
    c.header('Cache-Control', 'no-store')
  }
  return { ...props, tab: 'projects', project, ...(projectFull ? { projectFull } : {}) }
}

export async function tabProps(c: Context, path: string, slug: string, yearSegment?: string): Promise<JurisdictionProps> {
  const tab = tabOfSlug(slug)
  if (!tab) throw new HTTPException(404, { res: notFound() })
  if (yearSegment === undefined) return toLatestYear(c, path, `/${slug}`, tab)
  return { ...(await jurisdictionProps(c, path, yearSegment)), tab }
}

export async function routeProps(c: Context, segments: string[]): Promise<JurisdictionProps> {
  const [prefecture = '', ...rest] = segments
  const head = rest[0]
  const named = head !== undefined && !YEAR_SEGMENT.test(head) && head !== 'fields' && head !== FINANCE_SLUG && !tabOfSlug(head)
  const path = named ? `/${prefecture}/${head}` : `/${prefecture}`
  const [a, b, f, ...extra] = named ? rest.slice(1) : rest
  const props = await (async () => {
    if (extra.length) throw new HTTPException(404, { res: notFound() })
    if (a === undefined) return entryProps(c, path)
    if (a === FINANCE_SLUG) return b === undefined ? { ...(await jurisdictionProps(c, path)), tab: 'overview' as const } : Promise.reject(new HTTPException(404, { res: notFound() }))
    if (a === 'fields') return b !== undefined && f === undefined ? fieldProps(c, path, b) : Promise.reject(new HTTPException(404, { res: notFound() }))
    if (!YEAR_SEGMENT.test(a)) return b === undefined ? tabProps(c, path, a) : a === 'projects' && f === undefined ? projectProps(c, path, b) : Promise.reject(new HTTPException(404, { res: notFound() }))
    if (b === undefined) return toYearMoney(c, path, a)
    if (b === 'fields') return f !== undefined ? fieldProps(c, path, f, a) : Promise.reject(new HTTPException(404, { res: notFound() }))
    return f === undefined ? tabProps(c, path, b, a) : Promise.reject(new HTTPException(404, { res: notFound() }))
  })()
  return withSnapshot(c, props)
}

const SNAPSHOT_WAIT_MS = 3000
const FLOW_WAIT_MS = 6000

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('deadline')), ms)))
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

async function withSnapshot(c: Context, props: JurisdictionProps): Promise<JurisdictionProps> {
  if (props.kind !== 'page') return props
  const env = c.env as unknown as Env
  const year = props.year ?? appPageYears(props.data)[0]
  if (year === undefined) return props
  const entry = ENTRY_OF.get(props.data)
  const tabPhase = props.tab === 'money' ? 'initial' : props.tab === 'settled' ? 'settlement' : undefined
  const phase = tabPhase && hasDocument(props.data, year, tabPhase) ? tabPhase : undefined
  const account = new URL(c.req.url).searchParams.get('account') || ACCOUNT
  if (account !== ACCOUNT && (!phase || (entry && !entry.accounts?.[phase]?.[String(year)]?.includes(account)))) throw new HTTPException(404, { res: notFound() })
  const latestSettled = props.data.settlementYears.at(-1)
  const newest = year === appPageYears(props.data)[0]
  const [snapshot, expenditureFlow, revenueFlow, settledSummary, revenue] = await Promise.all([
    entry ? within(loadYearSnapshot(env, entry, year, props.project ? {} : { tab: props.tab === 'questions' ? 'money' : (props.tab ?? 'overview') }), SNAPSHOT_WAIT_MS).catch(() => undefined) : undefined,
    entry && phase ? within(loadFlowParts(env, entry.code, year, 'moku', phase, account), FLOW_WAIT_MS)
      .then(({ drills, loose }): PageFlow | undefined => (drills.length ? { year, phase, account, drills, loose } : undefined))
      .catch(() => undefined) : undefined,
    entry && phase && account === ACCOUNT ? within(loadRevenueFlow(env, entry.code, year, phase), FLOW_WAIT_MS).catch(() => []) : [],
    newest && latestSettled !== undefined && (latestSettled !== year || phase === 'initial' || props.tab === 'questions') ? within(loadSettlementSummary(env, props.data.code, latestSettled), SNAPSHOT_WAIT_MS).catch(() => undefined) : undefined,
    entry && phase ? loadRevenue(env, entry.code) : undefined,
  ])
  const flow = expenditureFlow && revenueFlow.length ? { ...expenditureFlow, revenue: revenueFlow } : expenditureFlow
  const opened = snapshot?.years[String(year)]
  const headline: Headline | undefined = newest
    ? {
        ...(settledSummary ? { settlement: settledSummary } : opened && opened.kind === 'settlement' ? { settlement: { year, yen: opened.total, areas: areasOfFields(opened.fields) } } : {}),
        ...(opened && opened.kind === 'initial' && opened.total > 0 ? { budget: { year, yen: opened.total } } : {}),
      }
    : undefined
  if (!snapshot || (phase && !flow)) {
    c.header('x-revalidate', '0')
    c.header('Cache-Control', 'no-store')
  }
  const mokuIdsOf = (drills: PageFlow['drills']) => drills.flatMap((k) => k.kou.flatMap((o) => o.moku.map((m) => m.id)))
  const mokuIds = flow ? [...mokuIdsOf(flow.drills), ...flow.loose.map((m) => m.id)] : []
  const revenueMokuIds = flow?.revenue ? mokuIdsOf(flow.revenue) : []
  const setsu = entry && flow && phase
    ? defer(async () => {
        const [expenditure, revenue] = await Promise.all([
          loadMokuBreakdowns(env, entry.code, year, mokuIds, phase, account),
          revenueMokuIds.length ? loadRevenueSetsuByMoku(env, entry.code, year, revenueMokuIds, phase).catch(() => new Map()) : new Map(),
        ])
        return { setsu: Object.fromEntries([...expenditure.setsu, ...revenue]), projects: Object.fromEntries(expenditure.projects) }
      })
    : undefined
  const data = headline || revenue ? { ...props.data, ...(headline ? { headline } : {}), ...(revenue ? { revenue } : {}) } : undefined
  return { ...props, ...(data ? { data } : {}), ...(snapshot ? { snapshot } : {}), ...(flow ? { flow } : {}), ...(setsu ? { setsu } : {}) }
}

const areasOfFields = (fields: Record<string, number>) =>
  [...DOMAIN_FRAMES, OTHER_FRAME]
    .map((f) => ({ name: f.name, yen: fields[f.id] ?? 0, other: f.id === OTHER_FRAME.id }))
    .filter((a) => a.yen > 0)
    .sort((a, b) => Number(a.other) - Number(b.other) || b.yen - a.yen)

export const jurisdictionHead = (p: JurisdictionProps): Head => {
  if (p.kind !== 'page') return emptyHead(p.entry)
  if (p.projectFull) return projectHead(p.data, p.projectFull)
  if (p.project) return projectFallbackHead(p.data, p.project)
  if (p.tab === 'overview') return financeHead(p.data)
  if (p.questions) return questionsHead(p.data)
  const year = p.year ?? appPageYears(p.data)[0]
  const opened = year === undefined ? undefined : p.snapshot?.years[String(year)]
  return pageHead(p.data, p.year, p.tab && p.tab !== 'questions' ? { tab: p.tab } : undefined, opened && year !== undefined ? { year, kind: opened.kind, yen: opened.total, originTitle: opened.originTitle, areas: areasOfFields(opened.fields) } : undefined)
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
