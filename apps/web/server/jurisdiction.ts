import { largestFirst, type Drill, type FlowDepth, type Line, type Moku, type PageData, type Population, type RevenueDrill, type RevenueFlow, type Setsu } from '../jurisdiction/types'
import type { Env } from './env'
import { apiCall, FudokiApiError, pageOf, type ApiCall, type WebOpInput, type WebOpOutput } from './fudoki-api'
import { namesOf, pathsIn } from './subject-path'
import { idOf, jurisdictionCodeOf } from '../resource-name'
import { isPathOf, jurisdictionPath, lookupOf, prefecturePathOf } from '../jurisdiction/path'
import { loadPopulations } from './population'

export const ACCOUNT = '一般会計'
const MAX_YEARS = 5

type SearchBody = WebOpInput<'search_expenditure_subjects'>
type DetailBody = WebOpInput<'search_expenditure_details'>
type Where = NonNullable<SearchBody['where']>

const searchSubjects = (env: Env, json: SearchBody) => apiCall(env)('search_expenditure_subjects', json)
const searchDetails = (env: Env, json: DetailBody) => apiCall(env)('search_expenditure_details', json)

type ApiSubject = WebOpOutput<'search_expenditure_subjects'>['subjects'][number]
type ApiDetail = WebOpOutput<'search_expenditure_details'>['details'][number]
export interface CatalogEntry {
  code: string
  name: string
  path: string
  prefecture: string
  prefecturePath: string | null
  settlementYears: number[]
  initialYears: number[]
  accounts?: Record<DocumentKind, Record<string, string[]>>
  evaluationYears: number[]
  officialUrl: string | null
  population: Population | null
  populations: Population[]
}

const amount = (n: { amount_yen: number | null }) => ({ yen: n.amount_yen ?? 0, ...(n.amount_yen === null ? { amountMissing: true as const } : {}) })
type OriginUrls = Map<string, string>
const srcOf = (n: { origin_id: string; location: Parameters<typeof pageOf>[0] }, origins?: OriginUrls) => {
  const url = origins?.get(n.origin_id)
  const page = pageOf(n.location)
  return url ? { src: page ? `${url}#page=${page}` : url } : {}
}
const line = (n: ApiSubject, origins?: OriginUrls): Line => ({ id: idOf(n.name), name: n.display_name, ...amount(n), ...srcOf(n, origins) })

type ApiJurisdiction = WebOpOutput<'list_jurisdictions'>['jurisdictions'][number]
type ApiExpenditure = WebOpOutput<'list_expenditures'>['expenditures'][number]
type ApiEvaluation = WebOpOutput<'list_evaluations'>['evaluations'][number]

async function readAll<T>(page: (token?: string) => Promise<{ next_page_token: string | null; items: T[] }>): Promise<T[]> {
  const out: T[] = []
  let token: string | undefined
  do {
    const r = await page(token)
    out.push(...r.items)
    token = r.next_page_token ?? undefined
  } while (token)
  return out
}

const readJurisdictions = (env: Env, prefectureCode?: string) =>
  readAll((token) =>
    apiCall(env)('list_jurisdictions', { page_size: 100, ...(prefectureCode ? { prefecture_code: prefectureCode } : {}), ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.jurisdictions, next_page_token: r.next_page_token }))
  )
const readExpenditures = (env: Env, code?: string) =>
  readAll((token) =>
    apiCall(env)('list_expenditures', { parent: `jurisdictions/${code ?? '-'}`, page_size: 1000, ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.expenditures, next_page_token: r.next_page_token }))
  )
const readEvaluations = (env: Env, code?: string) =>
  readAll((token) =>
    apiCall(env)('list_evaluations', { parent: `jurisdictions/${code ?? '-'}`, page_size: 1000, ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.evaluations, next_page_token: r.next_page_token }))
  )

const groupBy = <T extends { name: string }>(rows: T[]) => {
  const out = new Map<string, T[]>()
  for (const r of rows) {
    const code = jurisdictionCodeOf(r.name)
    out.set(code, [...(out.get(code) ?? []), r])
  }
  return out
}

function toCatalogEntry(j: ApiJurisdiction, expenditures: ApiExpenditure[], evaluations: ApiEvaluation[], populations: Population[]): CatalogEntry {
  const general = (kind: DocumentKind) => [...new Set(expenditures.filter((e) => e.document_kind === kind && e.account_name === ACCOUNT).map((e) => e.fiscal_year))].sort((a, b) => a - b)
  const accountsOf = (kind: DocumentKind) => {
    const out: Record<string, string[]> = {}
    for (const e of expenditures) if (e.document_kind === kind && !(out[String(e.fiscal_year)] ??= []).includes(e.account_name)) out[String(e.fiscal_year)]!.push(e.account_name)
    return out
  }
  return {
    code: jurisdictionCodeOf(j.name),
    name: j.display_name,
    path: jurisdictionPath(j),
    prefecture: j.prefecture_name,
    prefecturePath: prefecturePathOf(j),
    settlementYears: general('settlement'),
    initialYears: general('initial'),
    accounts: { initial: accountsOf('initial'), settlement: accountsOf('settlement') },
    evaluationYears: [...new Set(evaluations.map((e) => e.fiscal_year))].sort((a, b) => a - b),
    officialUrl: j.official_url,
    population: populations.at(-1) ?? null,
    populations,
  }
}

export async function loadCatalog(env: Env): Promise<CatalogEntry[]> {
  const [rows, expenditures, evaluations] = await Promise.all([readJurisdictions(env), readExpenditures(env), readEvaluations(env)])
  const codes = rows.map((j) => jurisdictionCodeOf(j.name))
  const populations = await loadPopulations(env, codes)
  const exp = groupBy(expenditures)
  const evals = groupBy(evaluations)
  return rows.map((j, i) => toCatalogEntry(j, exp.get(codes[i]!) ?? [], evals.get(codes[i]!) ?? [], populations.get(codes[i]!) ?? []))
}

const SETTLED_REUSE_MS = 60_000
const settledMemo = new WeakMap<Env, { at: number; codes: Set<string> }>()
export async function loadSettledCodes(env: Env): Promise<Set<string>> {
  const hit = settledMemo.get(env)
  if (hit && Date.now() - hit.at < SETTLED_REUSE_MS) return hit.codes
  const settled = await readAll((token) =>
    apiCall(env)('list_expenditures', { parent: 'jurisdictions/-', document_kind: 'settlement', account_name: ACCOUNT, page_size: 1000, ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.expenditures, next_page_token: r.next_page_token }))
  )
  const codes = new Set(settled.map((e) => jurisdictionCodeOf(e.name)))
  settledMemo.set(env, { at: Date.now(), codes })
  return codes
}

export async function loadPrefectureJurisdictions(env: Env, prefectureCode: string): Promise<{ code: string; name: string; path: string }[]> {
  return (await readJurisdictions(env, prefectureCode)).map((j) => ({ code: jurisdictionCodeOf(j.name), name: j.display_name, path: jurisdictionPath(j) }))
}

export async function jurisdictionAt(call: ApiCall, path: string): Promise<ApiJurisdiction | null> {
  const lookup = lookupOf(path)
  if (!lookup) return null
  return (await call('list_jurisdictions', lookup)).jurisdictions.find((j) => isPathOf(path, j)) ?? null
}

export async function loadCatalogEntry(env: Env, code: string, known?: ApiJurisdiction): Promise<CatalogEntry | null> {
  const read = await Promise.all([
    known ?? apiCall(env)('get_jurisdiction', { name: `jurisdictions/${code}` }),
    readExpenditures(env, code),
    readEvaluations(env, code),
    loadPopulations(env, [code]),
  ]).catch((e) => {
    if (e instanceof FudokiApiError && e.status === 404) return null
    throw e
  })
  if (!read) return null
  const [j, expenditures, evaluations, populations] = read
  return toCatalogEntry(j, expenditures, evaluations, populations.get(code) ?? [])
}

export type DocumentKind = 'settlement' | 'initial'

async function searchAll<K extends 'subjects' | 'details'>(env: Env, table: K, code: string, year: number, where: Record<string, unknown>, documentKind: DocumentKind = 'settlement', account: string = ACCOUNT, origins?: OriginUrls): Promise<(K extends 'subjects' ? ApiSubject : ApiDetail)[]> {
  const out: (ApiSubject | ApiDetail)[] = []
  let token: string | undefined
  do {
    const body = {
      parent: `jurisdictions/${code}/expenditures/-`,
      document_kind: documentKind,
      fiscal_year: { min: year, max: year },
      where: { account_name: { eq: [account] }, ...where } as Where & DetailBody['where'],
      order_by: [{ column: 'amount_yen', desc: true }],
      page_size: 1000,
      ...(token ? { page_token: token } : {}),
    } satisfies SearchBody & DetailBody
    const r = table === 'subjects' ? await searchSubjects(env, body) : await searchDetails(env, body)
    out.push(...('subjects' in r ? r.subjects : r.details))
    for (const o of r.origins) origins?.set(o.origin_id, o.url)
    token = r.next_page_token ?? undefined
  } while (token)
  return out as (K extends 'subjects' ? ApiSubject : ApiDetail)[]
}

const kanKouOf = (paths: ReturnType<typeof pathsIn>, name: string): [string | null, string | null] => namesOf(paths.get(name)).slice(0, 2) as [string | null, string | null]

const byAmount = (a: { amount_yen: number | null }, b: { amount_yen: number | null }) => (b.amount_yen ?? 0) - (a.amount_yen ?? 0)

const pickBreakdown = (byBreakdown: Record<string, ApiDetail[]>) => byBreakdown.setsu?.length ? byBreakdown.setsu : (byBreakdown.project ?? [])

export async function loadProjectIdsByDetail(env: Env, code: string, year: number, kind: DocumentKind, detailIds: string[]): Promise<Record<string, string>> {
  const column = kind === 'initial' ? 'initial_expenditure_detail_id' : 'settlement_expenditure_detail_id'
  const chunks = Array.from({ length: Math.ceil(detailIds.length / 50) }, (_, i) => detailIds.slice(i * 50, (i + 1) * 50))
  const pages = await Promise.allSettled(chunks.map((ids) => apiCall(env)('search_project_years', { parent: `jurisdictions/${code}/projects/-`, fiscal_year: { min: year, max: year }, where: { [column]: { eq: ids } }, page_size: ids.length })))
  const done = pages.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : []))
  if (!done.length) throw (pages[0] as PromiseRejectedResult).reason
  const out: Record<string, string> = {}
  for (const r of done)
    for (const y of r.project_years) {
      const line = kind === 'initial' ? (y.kind === 'settlement' ? undefined : y.initial) : y.kind === 'initial' ? undefined : y.settlement
      if (line) out[idOf(line.detail)] = idOf(y.name.slice(0, y.name.lastIndexOf('/years/')))
    }
  return out
}

export async function loadSetsuByMoku(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<Map<string, Setsu[]>> {
  return (await loadMokuBreakdowns(env, code, year, mokuIds, kind, account)).setsu
}

export async function loadMokuBreakdowns(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<{ setsu: Map<string, Setsu[]>; projects: Map<string, Setsu[]> }> {
  const setsuByMoku = new Map<string, Setsu[]>()
  const projectsByMoku = new Map<string, Setsu[]>()
  const chunks = Array.from({ length: Math.ceil(mokuIds.length / 50) }, (_, i) => mokuIds.slice(i * 50, (i + 1) * 50))
  const origins: OriginUrls = new Map()
  const pages = await Promise.all(chunks.map((ids) => searchAll(env, 'details', code, year, { depth: { eq: [1] }, breakdown: { eq: ['setsu', 'project'] }, subject_id: { eq: ids } }, kind, account, origins)))
  for (const rows of pages) {
    const groups = new Map<string, Record<string, ApiDetail[]>>()
    for (const n of rows) {
      const subject = idOf(n.subject)
      const byBreakdown = groups.get(subject) ?? {}
      ;(byBreakdown[n.breakdown.kind] ??= []).push(n)
      groups.set(subject, byBreakdown)
    }
    const toSetsu = (n: ApiDetail): Setsu => ({ name: n.display_name, ...amount(n), ...(n.breakdown.kind === 'setsu' && n.breakdown.setsu ? { legalSetsu: n.breakdown.setsu } : {}), ...(n.breakdown.kind === 'project' ? { detailId: idOf(n.name) } : {}), ...srcOf(n, origins) })
    for (const [moku, byBreakdown] of groups) {
      const picked = pickBreakdown(byBreakdown)
      setsuByMoku.set(moku, [...picked].sort(byAmount).map(toSetsu))
      if (picked !== byBreakdown.project && byBreakdown.project?.length) projectsByMoku.set(moku, [...byBreakdown.project].sort(byAmount).map(toSetsu))
    }
  }
  return { setsu: setsuByMoku, projects: projectsByMoku }
}

export async function loadFlow(env: Env, code: string, year: number, depth: FlowDepth = 'kou', kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<Drill[]> {
  return (await loadFlowParts(env, code, year, depth, kind, account)).drills
}

export async function loadFlowParts(env: Env, code: string, year: number, depth: FlowDepth = 'kou', kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<{ drills: Drill[]; loose: Moku[] }> {
  const origins: OriginUrls = new Map()
  const subjects = await searchAll(env, 'subjects', code, year, { level: { eq: depth === 'kou' ? ['kan', 'kou'] : ['kan', 'kou', 'moku'] } }, kind, account, origins)
  const byParent = new Map<string, ApiSubject[]>()
  for (const n of subjects) {
    if (!n.parent_subject) continue
    const siblings = byParent.get(n.parent_subject) ?? []
    siblings.push(n)
    byParent.set(n.parent_subject, siblings)
  }
  const setsuByMoku = depth === 'setsu' ? await loadSetsuByMoku(env, code, year, subjects.filter((n) => n.level === 'moku').map((n) => idOf(n.name)), kind, account) : new Map<string, Setsu[]>()
  const placed = new Set<string>()
  const mokuOf = (m: ApiSubject, path: [string | null, string | null]): Moku => ({ ...line(m, origins), setsu: setsuByMoku.get(idOf(m.name)) ?? [], path })
  const drills = subjects.filter((n) => n.level === 'kan').sort(byAmount).map((kan) => ({
    kan: line(kan, origins),
    kou: (byParent.get(kan.name) ?? []).filter((n) => n.level === 'kou').sort(byAmount).map((kou) => ({
      ...line(kou, origins),
      moku: (byParent.get(kou.name) ?? []).filter((n) => n.level === 'moku').sort(byAmount).map((moku) => (placed.add(moku.name), mokuOf(moku, [kan.display_name, kou.display_name]))),
    })),
  }))
  const paths = pathsIn(subjects)
  const loose = subjects.filter((n) => n.level === 'moku' && !placed.has(n.name)).sort(byAmount).map((m) => mokuOf(m, kanKouOf(paths, m.name)))
  return { drills, loose }
}

export async function loadRevenueSetsuByMoku(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind, account: string = ACCOUNT): Promise<Map<string, Setsu[]>> {
  const setsuByMoku = new Map<string, Setsu[]>()
  const origins: OriginUrls = new Map()
  const chunks = Array.from({ length: Math.ceil(mokuIds.length / 50) }, (_, i) => mokuIds.slice(i * 50, (i + 1) * 50))
  const pages = await Promise.all(chunks.map(async (ids) => {
    const rows: RevenueDetail[] = []
    let token: string | undefined
    do {
      const r = await apiCall(env)('search_revenue_details', {
        parent: `jurisdictions/${code}/revenues/-`,
        document_kind: kind,
        fiscal_year: { min: year, max: year },
        where: { account_name: { eq: [account] }, depth: { eq: [1] }, subject_id: { eq: ids } } as WebOpInput<'search_revenue_details'>['where'],
        order_by: [{ column: 'amount_yen', desc: true }],
        page_size: 1000,
        ...(token ? { page_token: token } : {}),
      })
      rows.push(...r.details)
      for (const o of r.origins) origins.set(o.origin_id, o.url)
      token = r.next_page_token ?? undefined
    } while (token)
    return rows
  }))
  for (const n of pages.flat()) {
    const subject = idOf(n.subject)
    ;(setsuByMoku.get(subject) ?? setsuByMoku.set(subject, []).get(subject)!).push({ name: n.display_name, ...amount(n), ...srcOf(n, origins) })
  }
  return setsuByMoku
}
type RevenueDetail = WebOpOutput<'search_revenue_details'>['details'][number]

export async function loadRevenue(env: Env, code: string, year: number, kind: DocumentKind, account: string): Promise<RevenueFlow | null> {
  const { revenues } = await apiCall(env)('list_revenues', { parent: `jurisdictions/${code}`, fiscal_year: year, document_kind: kind, account_name: account, page_size: 1 })
  const total = revenues[0]?.total_yen ?? 0
  return total > 0 ? { total, drills: await loadRevenueFlow(env, code, year, kind, account) } : null
}

export async function loadRevenueFlow(env: Env, code: string, year: number, kind: DocumentKind, account: string = ACCOUNT): Promise<RevenueDrill[]> {
  const subjects: RevenueSubject[] = []
  const origins: OriginUrls = new Map()
  let token: string | undefined
  do {
    const r = await apiCall(env)('search_revenue_subjects', {
      parent: `jurisdictions/${code}/revenues/-`,
      document_kind: kind,
      fiscal_year: { min: year, max: year },
      where: { account_name: { eq: [account] } },
      order_by: [{ column: 'amount_yen', desc: true }],
      page_size: 1000,
      ...(token ? { page_token: token } : {}),
    })
    subjects.push(...r.subjects)
    for (const o of r.origins) origins.set(o.origin_id, o.url)
    token = r.next_page_token ?? undefined
  } while (token)
  const byParent = new Map<string, RevenueSubject[]>()
  for (const n of subjects) if (n.parent_subject) (byParent.get(n.parent_subject) ?? byParent.set(n.parent_subject, []).get(n.parent_subject)!).push(n)
  const lineOf = (n: RevenueSubject): Line => ({ id: idOf(n.name), name: n.display_name, ...amount(n), ...srcOf(n, origins) })
  return subjects.filter((n) => n.level === 'kan').sort(byAmount).map((kan) => ({
    kan: { ...lineOf(kan), category: kan.category },
    kou: (byParent.get(kan.name) ?? []).filter((n) => n.level === 'kou').sort(byAmount).map((kou) => ({
      ...lineOf(kou),
      moku: (byParent.get(kou.name) ?? []).filter((n) => n.level === 'moku').sort(byAmount).map((m) => ({ ...lineOf(m), setsu: [] })),
    })),
  }))
}
type RevenueSubject = WebOpOutput<'search_revenue_subjects'>['subjects'][number]

const sumYen = (lines: { yen: number; amountMissing?: true }[]) => lines.reduce((s, l) => s + (l.amountMissing ? 0 : l.yen), 0)
const partial = (lines: { amountMissing?: true }[]) => (lines.some((l) => l.amountMissing) ? { amountMissing: true as const } : {})

export async function loadAccountTotals(env: Env, code: string, year: number, kind: DocumentKind, accounts: string[]): Promise<{ name: string; yen: number; amountMissing?: true }[]> {
  const expenditures = (await apiCall(env)('list_expenditures', { parent: `jurisdictions/${code}`, fiscal_year: year, document_kind: kind, page_size: 1000 })).expenditures
  const totals = accounts.map((account) => ({ name: account, yen: expenditures.filter((e) => e.account_name === account).reduce((sum, e) => sum + e.total_yen, 0) }))
  return totals.filter((t) => t.yen > 0).sort((a, b) => Number(b.name === ACCOUNT) - Number(a.name === ACCOUNT) || b.yen - a.yen)
}

export async function loadBudgetTotal(env: Env, code: string, year: number): Promise<{ year: number; yen: number; amountMissing?: true }> {
  const kan = await searchAll(env, 'subjects', code, year, { level: { eq: ['kan'] } }, 'initial')
  const lines = kan.map((n) => amount(n))
  return { year, yen: sumYen(lines), ...partial(lines) }
}

export async function loadSettlementSummary(env: Env, code: string, year: number): Promise<{ year: number; yen: number; kan: { name: string; yen: number }[] }> {
  const kan = (await searchAll(env, 'subjects', code, year, { level: { eq: ['kan'] } })).map((n) => line(n))
  return { year, yen: sumYen(kan), kan: largestFirst(kan) }
}

export const shownSettlementYears = (settlementYears: number[]) => {
  const latest = settlementYears.at(-1)
  return latest === undefined ? [] : settlementYears.filter((year) => year >= latest - MAX_YEARS + 1)
}

export function pageBase(entry: CatalogEntry): Omit<PageData, 'prefectureLogo' | 'emblem' | 'neighbors'> | null {
  const settlementYears = shownSettlementYears(entry.settlementYears)
  const latest = settlementYears.at(-1)
  if (latest === undefined) return null
  return {
    code: entry.code,
    name: entry.name,
    path: entry.path,
    prefecturePath: entry.prefecturePath,
    prefecture: entry.prefecture,
    officialUrl: entry.officialUrl,
    population: entry.population,
    settlementYears,
    budgetYears: entry.initialYears.filter((y) => y > latest),
    initialYears: entry.initialYears,
  }
}

