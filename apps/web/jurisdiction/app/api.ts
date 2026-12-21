import { DIRECTION_LABELS } from '@fudoki/fiscal/codes'
import { cofogCodeOf, pageOf, type ApiCall, type WebOpInput, type WebOpOutput } from '../../server/fudoki-api'
import { fetchPaths, namesOf, type SubjectPath } from '../../server/subject-path'
import { idOf, jurisdictionCodeOf, parentOf } from '../../../../packages/fiscal/names'
import type { Sheet } from './data'
import type { Setsu } from '../types'

const ACCOUNT = '一般会計'
export const FIRST_PAGE = 10
const NEXT_PAGE = 30

export type Kind = 'initial' | 'settlement'
type SearchBody = WebOpInput<'search_project_years'>
type SearchResult = WebOpOutput<'search_project_years'>
type YearRow = SearchResult['project_years'][number]
type Project = WebOpOutput<'get_project'>
type Line = { detail: string; subject: string; amount_yen: number | null }

const initialOf = (y: YearRow): Line | null => (y.kind === 'settlement' ? null : y.initial)
const settlementOf = (y: YearRow): Line | null => (y.kind === 'initial' ? null : y.settlement)
const lineOf = (y: YearRow, kind: Kind) => (kind === 'initial' ? initialOf(y) : settlementOf(y))
const amountOf = (y: YearRow, kind: Kind) => lineOf(y, kind)?.amount_yen ?? null
const subjectNameOf = (y: YearRow, kind: Kind) => (lineOf(y, kind) ?? initialOf(y) ?? settlementOf(y))?.subject ?? null
const subjectOf = (y: YearRow, kind: Kind) => {
  const name = subjectNameOf(y, kind)
  return name ? idOf(name) : null
}
const fyOf = (y: YearRow) => Number(idOf(y.name))
const projectNameOf = (y: YearRow) => parentOf(y.name)
const projectIdOf = (y: YearRow) => idOf(projectNameOf(y))
const projectName = (code: string, id: string) => `jurisdictions/${code}/projects/${id}`
const projectsUnder = (code: string) => `jurisdictions/${code}/projects/-`
const startedOf = (p: Project | undefined) => (p?.first_year.kind === 'confirmed' ? p.first_year.fiscal_year : null)
const endedOf = (p: Project | undefined) => (p?.last_year.kind === 'confirmed' ? p.last_year.fiscal_year : null)

export type ProjRow = {
  id: string
  fy: number
  name: string
  dept: string | null
  path: (string | null)[]
  subject: string | null
  yen: number | null
  started: number | null
  ended: number | null
  details: string[]
  grade?: Sheet['grade']
}

export type ListQuery = {
  code: string
  year: number
  kind: Kind
  filter: 'all' | 'new' | 'ended'
  prevKind?: Kind
  subjects?: string[]
  cofog?: string[]
  q?: string
}
export type ListPage = { rows: ProjRow[]; next: string | null }

export const listKey = (q: ListQuery) => JSON.stringify([q.code, q.year, q.kind, q.filter, q.prevKind ?? null, q.subjects ?? null, q.cofog ?? null, q.q?.trim() || null])

const GLOB_BYTES = 50
function fitSearch(q: string): string {
  const bytes = (t: string) => new TextEncoder().encode(`*${t.replace(/[*?[]/g, '[$&]')}*`).length
  let t = q
  while (t && bytes(t) > GLOB_BYTES) t = Array.from(t).slice(0, -1).join('')
  return t
}

const BRACKET_DEPT = /\[([^[\]0-9０-９]*(?:課|部|局|室|所|係|センター|委員会|館))\]\s*$/
const PAREN_DEPT = /[(（]([^()（）0-9０-９]+)[)）]\s*$/
function parenDept(name: string): RegExpMatchArray | null {
  const found = name.match(PAREN_DEPT)
  const parts = found?.[1]?.split(/[、・,，]/) ?? []
  const ok = parts.length > 0
    && parts.every((p) => Array.from(p).length >= 3 && /(?:課|部|局|室|所|係|担当|センター|委員会|館)(?:〔[^〔〕]+〕)?$/.test(p) && !/(?:東|西|南|北|上)部$/.test(p))
    && parts.some((p) => /(?:課|部|局|担当)(?:〔[^〔〕]+〕)?$/.test(p))
  return ok ? found : null
}
const clean = (name: string) => {
  const text = name.replace(/【[^】]*】/g, '').replace(BRACKET_DEPT, '').trim()
  if (text !== name.trim()) return text
  const found = parenDept(text)
  return found && text.slice(0, found.index).trim() ? text.slice(0, found.index).trim() : text
}
const deptOf = (name: string) => name.match(/【([^】]+)】[^【】]*$/)?.[1] ?? name.match(BRACKET_DEPT)?.[1] ?? parenDept(name)?.[1] ?? null

const pathLineOf = (y: YearRow): { subject: string; document_kind: Kind } =>
  y.kind === 'settlement' ? { subject: y.settlement.subject, document_kind: 'settlement' } : { subject: y.initial.subject, document_kind: 'initial' }

async function yearPaths(call: ApiCall, years: YearRow[]): Promise<Map<string, SubjectPath>> {
  return fetchPaths(call, years.map((y) => ({ ...pathLineOf(y), fiscal_year: { min: fyOf(y), max: fyOf(y) } })))
}

const pathOf = (paths: Map<string, SubjectPath>, y: YearRow) => namesOf(paths.get(pathLineOf(y).subject))

function toRow(y: YearRow, kind: Kind, p: Project | undefined, paths: Map<string, SubjectPath>): ProjRow {
  return {
    id: projectIdOf(y),
    fy: fyOf(y),
    name: clean(y.display_name),
    dept: deptOf(y.display_name),
    path: pathOf(paths, y),
    subject: subjectOf(y, kind),
    yen: amountOf(y, kind),
    started: startedOf(p),
    ended: endedOf(p),
    details: [initialOf(y)?.detail, settlementOf(y)?.detail].filter((x): x is string => !!x).map(idOf),
  }
}

const searchYears = (call: ApiCall, json: SearchBody) => call('search_project_years', json)

const rowsOf = async (call: ApiCall, r: SearchResult, kind: Kind) => {
  const names = [...new Set(r.project_years.map(projectNameOf))]
  const [found, paths] = await Promise.all([Promise.all(names.map((name) => call('get_project', { name }).catch(() => undefined))), yearPaths(call, r.project_years)])
  const projects = new Map(names.map((name, i) => [name, found[i]]))
  return r.project_years.map((y) => toRow(y, kind, projects.get(projectNameOf(y)), paths))
}

function bodyOf(q: ListQuery, pageSize: number, token?: string): { body: SearchBody; kind: Kind } {
  const ended = q.filter === 'ended'
  const fy = ended ? q.year - 1 : q.year
  const kind = ended ? (q.prevKind ?? 'settlement') : q.kind
  const amount = kind === 'initial' ? 'budget_yen' : 'settled_yen'
  const where: Record<string, unknown> = {
    account_name: { eq: [ACCOUNT] },
    parent_project_id: { is_null: true },
    ...(ended ? { last_year: { eq: [fy] }, last_year_kind: { eq: ['confirmed'] } } : { [amount]: { is_null: false } }),
    ...(q.filter === 'new' ? { first_year: { eq: [q.year] }, first_year_kind: { eq: ['confirmed'] } } : {}),
    ...(q.subjects ? { [`${kind}_expenditure_subject_id`]: { eq: q.subjects } } : {}),
    ...(q.cofog ? { [`${kind}_cofog_code`]: { eq: q.cofog } } : {}),
    ...(q.q?.trim() ? { display_name: { contains: fitSearch(q.q.trim()) } } : {}),
  }
  return {
    kind,
    body: { parent: projectsUnder(q.code), fiscal_year: { min: fy, max: fy }, where, order_by: [{ column: amount, desc: true }], page_size: pageSize, ...(token ? { page_token: token } : {}) } as SearchBody,
  }
}

export async function readListPage(call: ApiCall, q: ListQuery, token?: string): Promise<ListPage> {
  if (q.subjects && !q.subjects.length) return { rows: [], next: null }
  const { body, kind } = bodyOf(q, token ? NEXT_PAGE : FIRST_PAGE, token)
  const r = await searchYears(call, body)
  const rows = await withGrades(call, q.code, await rowsOf(call, r, kind))
  return { rows, next: r.next_page_token ?? null }
}

async function withGrades(call: ApiCall, code: string, rows: ProjRow[]): Promise<ProjRow[]> {
  const fy = rows[0]?.fy
  if (fy === undefined) return rows
  const sheets = await readSheetsOfProjects(call, code, { min: fy, max: fy }, rows.map((p) => p.id)).catch(() => [])
  const grade = new Map<string, Sheet['grade']>()
  for (const s of sheets) for (const id of s.projects) if (s.grade && !grade.has(id)) grade.set(id, s.grade)
  return rows.map((p) => (grade.has(p.id) ? { ...p, grade: grade.get(p.id) } : p))
}

type SheetBody = WebOpInput<'search_evaluation_sheets'>
type SheetResult = WebOpOutput<'search_evaluation_sheets'>

export const toSheet = (s: SheetResult['sheets'][number], origins: SheetResult['origins'], fy: number): Sheet => ({
  id: idOf(s.name),
  resource: s.name,
  fy,
  name: s.display_name,
  grade: s.outlook?.grade ?? null,
  dir: s.direction,
  dc: s.outlook?.code ?? null,
  dl: s.outlook ? DIRECTION_LABELS[s.outlook.code] : null,
  div: s.department,
  acct: s.budget_subject.account_name ?? '',
  b: s.budget_yen,
  s: s.settled_yen,
  projects: s.projects.map(idOf),
  url: origins.find((o) => o.origin_id === s.origin_id)?.url ?? '',
  origin: s.origin_id,
  page: s.page,
})

const searchSheets = async (call: ApiCall, code: string, year: number | { min: number; max: number }, where: Record<string, unknown>, pageSize: number, token?: string, projectIds?: string[]) => {
  const r = await call('search_evaluation_sheets', { parent: `jurisdictions/${code}/evaluations/-`, fiscal_year: typeof year === 'number' ? { min: year, max: year } : year, where: projectIds ? { ...where, project_id: { eq: projectIds } } : where, order_by: [{ column: 'settled_yen', desc: true }], page_size: pageSize, ...(token ? { page_token: token } : {}) } as SheetBody)
  const evaluations = [...new Set(r.sheets.map((s) => parentOf(s.name)))]
  const found = await Promise.all(evaluations.map((name) => call('get_evaluation', { name })))
  const years = new Map(found.map((e) => [e.name, e.fiscal_year]))
  return { rows: r.sheets.flatMap((s) => (years.has(parentOf(s.name)) ? [toSheet(s, r.origins, years.get(parentOf(s.name))!)] : [])), next: r.next_page_token ?? null }
}

const MAX_SHEET_YEARS = 5
const PROJECT_CHUNK = 80

async function readSheetsOfProjects(call: ApiCall, code: string, years: { min: number; max: number }, projectIds: string[]): Promise<Sheet[]> {
  const chunks = Array.from({ length: Math.ceil(projectIds.length / PROJECT_CHUNK) }, (_, i) => projectIds.slice(i * PROJECT_CHUNK, (i + 1) * PROJECT_CHUNK))
  const pages = await Promise.all(chunks.map((c) => searchSheets(call, code, years, { account_name: { eq: [ACCOUNT] } }, 1000, undefined, c)))
  const seen = new Set<string>()
  return pages.flatMap((p) => p.rows).filter((s) => !seen.has(s.id) && seen.add(s.id))
}

export type ProjectFull = {
  id: string
  code: string
  name: string
  dept: string | null
  path: (string | null)[]
  started: number | null
  ended: number | null
  y: Record<string, { b: number | null; s: number | null }>
  kids: { name: string; yen: number | null; id?: string; fy?: number; kind?: Kind }[]
  subject: string | null
  sheets: Sheet[]
  year?: number
  kind?: Kind
  cofog?: string | null
  ancestors?: { id: string; name: string }[]
  grades?: Record<string, NonNullable<Sheet['grade']>>
  gradeSrc?: Record<string, string>
  src?: Record<string, { b?: string; s?: string }>
}

async function yearsOf(call: ApiCall, name: string): Promise<YearRow[]> {
  const out: YearRow[] = []
  let token: string | undefined
  do {
    const r = await call('list_project_years', { parent: name, page_size: 1000, ...(token ? { page_token: token } : {}) })
    out.push(...r.project_years)
    token = r.next_page_token ?? undefined
  } while (token)
  return out
}

export async function readProjectFull(call: ApiCall, code: string, id: string, at?: { year: number; kind: Kind }): Promise<ProjectFull> {
  const name = projectName(code, id)
  const [p, years] = await Promise.all([call('get_project', { name }), yearsOf(call, name)])
  const latest = years.at(-1)
  const year = at?.year ?? (latest ? fyOf(latest) : new Date().getFullYear())
  const kind: Kind = at?.kind ?? (latest && settlementOf(latest)?.amount_yen != null ? 'settlement' : 'initial')
  const first = years[0] ? fyOf(years[0]) : year
  const span = at ? { min: year, max: year } : { min: Math.max(first, year - (MAX_SHEET_YEARS - 1)), max: year }
  const kids = await searchYears(call, { parent: projectsUnder(code), fiscal_year: span, where: { parent_project_id: { eq: [id] } }, order_by: [{ column: kind === 'initial' ? 'budget_yen' : 'settled_yen', desc: true }], page_size: 1000 } as SearchBody)
  const sheets = at ? await readSheetsOfProjects(call, code, span, [id, ...kids.project_years.map(projectIdOf)]) : []
  const here = years.find((y) => fyOf(y) === year) ?? latest
  const subject = here ? subjectOf(here, kind) : null
  const subjectName = here ? subjectNameOf(here, kind) : null
  const [cofog, src, ancestors, graded, paths] = await Promise.all([
    at || !subjectName ? null : subjectCofog(call, subjectName),
    at ? undefined : sourcesOf(call, years),
    at ? undefined : ancestorsOf(call, p.parent_project),
    at ? undefined : gradesOf(call, code, span, id),
    latest ? yearPaths(call, [latest]) : new Map<string, SubjectPath>(),
  ])
  return {
    id,
    code: jurisdictionCodeOf(p.name),
    name: clean(p.display_name),
    dept: deptOf(latest?.display_name ?? p.display_name),
    path: latest ? pathOf(paths, latest) : [],
    started: startedOf(p),
    ended: endedOf(p),
    y: Object.fromEntries(years.map((y) => [String(fyOf(y)), { b: amountOf(y, 'initial'), s: amountOf(y, 'settlement') }])),
    kids: at ? kids.project_years.map((k) => ({ name: clean(k.display_name), yen: amountOf(k, kind) })) : latestKids(kids.project_years),
    subject,
    sheets,
    ...(at ? {} : { year, kind, cofog, src, ancestors, grades: graded?.grades, gradeSrc: graded?.gradeSrc }),
  }
}

async function gradesOf(call: ApiCall, code: string, span: { min: number; max: number }, id: string): Promise<{ grades: NonNullable<ProjectFull['grades']>; gradeSrc: NonNullable<ProjectFull['gradeSrc']> }> {
  const sheets = await readSheetsOfProjects(call, code, span, [id]).catch(() => [])
  const grades: NonNullable<ProjectFull['grades']> = {}
  const gradeSrc: NonNullable<ProjectFull['gradeSrc']> = {}
  for (const s of sheets) {
    const fy = String(s.fy)
    if (!s.grade || !s.projects.includes(id) || grades[fy]) continue
    grades[fy] = s.grade
    if (s.url) gradeSrc[fy] = `${s.url}#page=${s.page}`
  }
  return { grades, gradeSrc }
}

async function ancestorsOf(call: ApiCall, parent: string | null): Promise<NonNullable<ProjectFull['ancestors']>> {
  const out: NonNullable<ProjectFull['ancestors']> = []
  for (let name = parent; name && out.length < 8; ) {
    const x = await call('get_project', { name }).catch(() => null)
    if (!x) break
    out.unshift({ id: idOf(name), name: clean(x.display_name) })
    name = x.parent_project
  }
  return out
}

async function sourcesOf(call: ApiCall, years: YearRow[]): Promise<NonNullable<ProjectFull['src']>> {
  const lines = years.flatMap((y) => [['b', fyOf(y), initialOf(y)], ['s', fyOf(y), settlementOf(y)]] as const).filter((x): x is readonly ['b' | 's', number, Line] => !!x[2])
  const roots = new Map<string, Promise<WebOpOutput<'get_expenditure'>>>()
  const rootOf = (name: string) => roots.get(name) ?? roots.set(name, call('get_expenditure', { name })).get(name)!
  const found = await Promise.all(
    lines.map(async ([k, fy, line]) => {
      try {
        const [d, root] = await Promise.all([call('get_expenditure_detail', { name: line.detail }), rootOf(parentOf(line.detail))])
        const origin = root.origins.find((o) => o.origin_id === d.origin_id)
        const page = pageOf(d.location)
        return origin ? ([k, fy, page != null ? `${origin.url}#page=${page}` : origin.url] as const) : null
      } catch {
        return null
      }
    })
  )
  const out: NonNullable<ProjectFull['src']> = {}
  for (const x of found) if (x) (out[String(x[1])] ??= {})[x[0]] = x[2]
  return out
}

function latestKids(rows: SearchResult['project_years']): ProjectFull['kids'] {
  const last = new Map<string, SearchResult['project_years'][number]>()
  for (const y of rows) {
    const before = last.get(projectIdOf(y))
    if ((before ? fyOf(before) : 0) < fyOf(y)) last.set(projectIdOf(y), y)
  }
  return [...last.values()]
    .map((y) => {
      const kind: Kind = amountOf(y, 'settlement') != null ? 'settlement' : 'initial'
      return { id: projectIdOf(y), name: clean(y.display_name), yen: amountOf(y, kind), fy: fyOf(y), kind }
    })
    .sort((a, b) => (b.yen ?? -1) - (a.yen ?? -1))
}

async function subjectCofog(call: ApiCall, subject: string): Promise<string | null> {
  const r = await call('get_expenditure_subject', { name: subject }).catch(() => null)
  return r ? cofogCodeOf(r) : null
}

export async function readProjectOfId(call: ApiCall, code: string, id: string, year: number, kind: Kind): Promise<ProjRow | null> {
  const r = await searchYears(call, { parent: projectsUnder(code), fiscal_year: { min: year, max: year }, where: { project_id: { eq: [id] } }, page_size: 1 } as SearchBody)
  return (await rowsOf(call, r, kind))[0] ?? null
}

async function webApi<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init)
  if (!r.ok) throw new Error(`${path} ${r.status}`)
  return (await r.json()) as T
}

export const listPage = (q: ListQuery, token?: string): Promise<ListPage> =>
  webApi('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q, ...(token ? { token } : {}) }) })

export const projectLatest = (code: string, id: string): Promise<ProjectFull> => webApi(`/api/projects/${encodeURIComponent(id)}?${new URLSearchParams({ code })}`)

export const fieldSubjects = (code: string, year: number, kind: Kind): Promise<Record<string, string[]>> => webApi(`/api/jurisdictions/${code}/${year}/field-subjects?kind=${kind}`)

export const projectLinks = (code: string, year: number, kind: Kind, detailIds: string[]): Promise<Record<string, string>> =>
  webApi(`/api/jurisdictions/${code}/${year}/project-links?${new URLSearchParams([['kind', kind], ...detailIds.map((id) => ['detail', id])])}`)
