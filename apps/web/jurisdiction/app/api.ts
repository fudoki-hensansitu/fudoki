import type { ApiCall, WebOpInput, WebOpOutput } from '../../server/fudoki-api'
import type { Sheet } from './data'
import type { Setsu } from '../types'

const ACCOUNT = '一般会計'
export const FIRST_PAGE = 10
const NEXT_PAGE = 30

export type Kind = 'initial' | 'settlement'
type SearchBody = WebOpInput<'search_projects'>
type SearchResult = WebOpOutput<'search_projects'>
type YearRow = SearchResult['project_years'][number]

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

type ProjectOf = SearchResult['projects'][number]

function toRow(y: YearRow, kind: Kind, p: ProjectOf | undefined): ProjRow {
  return {
    id: y.project_id,
    fy: y.fiscal_year,
    name: clean(y.name),
    dept: deptOf(y.name),
    path: [y.kan_name, y.kou_name, y.moku_name],
    subject: (kind === 'initial' ? y.initial_expenditure_subject_id : y.settlement_expenditure_subject_id) ?? y.initial_expenditure_subject_id ?? y.settlement_expenditure_subject_id,
    yen: kind === 'initial' ? y.budget_yen : y.settled_yen,
    started: p?.first_year_kind === 'confirmed' ? p.first_year : null,
    ended: p?.last_year_kind === 'confirmed' ? p.last_year : null,
    details: [y.initial_expenditure_detail_id, y.settlement_expenditure_detail_id].filter((x): x is string => !!x),
  }
}

const searchYears = (call: ApiCall, json: SearchBody) => call('search_projects', json)

const rowsOf = (r: SearchResult, kind: Kind) => {
  const projects = new Map(r.projects.map((p) => [p.project_id, p]))
  return r.project_years.map((y) => toRow(y, kind, projects.get(y.project_id)))
}

function bodyOf(q: ListQuery, pageSize: number, token?: string): { body: SearchBody; kind: Kind } {
  const ended = q.filter === 'ended'
  const fy = ended ? q.year - 1 : q.year
  const kind = ended ? (q.prevKind ?? 'settlement') : q.kind
  const amount = kind === 'initial' ? 'budget_yen' : 'settled_yen'
  const where: Record<string, unknown> = {
    jurisdiction_code: { eq: [q.code] },
    account_name: { eq: [ACCOUNT] },
    parent_project_id: { is_null: true },
    ...(ended ? { last_year: { eq: [fy] }, last_year_kind: { eq: ['confirmed'] } } : { [amount]: { is_null: false } }),
    ...(q.filter === 'new' ? { first_year: { eq: [q.year] }, first_year_kind: { eq: ['confirmed'] } } : {}),
    ...(q.subjects ? { [`${kind}_expenditure_subject_id`]: { eq: q.subjects } } : {}),
    ...(q.cofog ? { [`${kind}_cofog_code`]: { eq: q.cofog } } : {}),
    ...(q.q?.trim() ? { name: { contains: fitSearch(q.q.trim()) } } : {}),
  }
  return {
    kind,
    body: { fiscal_year: { min: fy, max: fy }, where, order_by: [{ column: amount, desc: true }], page_size: pageSize, ...(token ? { page_token: token } : {}) } as SearchBody,
  }
}

export async function readListPage(call: ApiCall, q: ListQuery, token?: string): Promise<ListPage> {
  if (q.subjects && !q.subjects.length) return { rows: [], next: null }
  const { body, kind } = bodyOf(q, token ? NEXT_PAGE : FIRST_PAGE, token)
  const r = await searchYears(call, body)
  const rows = await withGrades(call, rowsOf(r, kind))
  return { rows, next: r.next_page_token ?? null }
}

async function withGrades(call: ApiCall, rows: ProjRow[]): Promise<ProjRow[]> {
  const fy = rows[0]?.fy
  if (fy === undefined) return rows
  const sheets = await readSheetsOfProjects(call, { min: fy, max: fy }, rows.map((p) => p.id)).catch(() => [])
  const grade = new Map<string, Sheet['grade']>()
  for (const s of sheets) for (const id of s.projects) if (s.grade && !grade.has(id)) grade.set(id, s.grade)
  return rows.map((p) => (grade.has(p.id) ? { ...p, grade: grade.get(p.id) } : p))
}

type SheetBody = WebOpInput<'search_evaluation_sheets'>
type SheetResult = WebOpOutput<'search_evaluation_sheets'>

export const toSheet = (s: SheetResult['sheets'][number], origins: SheetResult['origins']): Sheet => ({
  id: s.sheet_id,
  fy: s.fiscal_year,
  name: s.name,
  grade: s.outlook?.grade ?? null,
  dir: s.direction,
  dc: s.outlook?.code ?? null,
  dl: s.outlook?.label ?? null,
  div: s.division,
  acct: s.account_name ?? '',
  b: s.budget_yen,
  s: s.settled_yen,
  projects: s.project_ids,
  url: origins.find((o) => o.origin_id === s.origin_id)?.url ?? '',
  origin: s.origin_id,
  page: s.page,
})

const searchSheets = async (call: ApiCall, year: number | { min: number; max: number }, where: Record<string, unknown>, pageSize: number, token?: string, projectIds?: string[]) => {
  const r = await call('search_evaluation_sheets', { fiscal_year: typeof year === 'number' ? { min: year, max: year } : year, where, order_by: [{ column: 'settled_yen', desc: true }], page_size: pageSize, ...(projectIds ? { project_ids: projectIds } : {}), ...(token ? { page_token: token } : {}) } as SheetBody)
  return { rows: r.sheets.map((s) => toSheet(s, r.origins)), next: r.next_page_token ?? null }
}

const MAX_SHEET_YEARS = 5
const PROJECT_CHUNK = 200

async function readSheetsOfProjects(call: ApiCall, years: { min: number; max: number }, projectIds: string[]): Promise<Sheet[]> {
  const chunks = Array.from({ length: Math.ceil(projectIds.length / PROJECT_CHUNK) }, (_, i) => projectIds.slice(i * PROJECT_CHUNK, (i + 1) * PROJECT_CHUNK))
  const pages = await Promise.all(chunks.map((c) => searchSheets(call, years, { account_name: { eq: [ACCOUNT] } }, 1000, undefined, c)))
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

export async function readProjectFull(call: ApiCall, id: string, at?: { year: number; kind: Kind }): Promise<ProjectFull> {
  const p = await call('get_project', { project_id: id })
  const latest = p.years.at(-1)
  const year = at?.year ?? latest?.fiscal_year ?? new Date().getFullYear()
  const kind: Kind = at?.kind ?? (latest?.settled_yen != null ? 'settlement' : 'initial')
  const first = p.years[0]?.fiscal_year ?? year
  const span = at ? { min: year, max: year } : { min: Math.max(first, year - (MAX_SHEET_YEARS - 1)), max: year }
  const kids = await searchYears(call, { fiscal_year: span, where: { parent_project_id: { eq: [id] } }, order_by: [{ column: kind === 'initial' ? 'budget_yen' : 'settled_yen', desc: true }], page_size: 1000 } as SearchBody)
  const sheets = at ? await readSheetsOfProjects(call, span, [id, ...kids.project_years.map((k) => k.project_id)]) : []
  const here = p.years.find((y) => y.fiscal_year === year) ?? latest
  const subject = here ? (kind === 'initial' ? here.initial_expenditure_subject_id : here.settlement_expenditure_subject_id) ?? here.initial_expenditure_subject_id ?? here.settlement_expenditure_subject_id : null
  const [cofog, src, ancestors, graded] = at
    ? [undefined, undefined, undefined, undefined]
    : await Promise.all([
        subject ? subjectCofog(call, subject, here!, year) : null,
        sourcesOf(call, p.years),
        ancestorsOf(call, p.project.parent_project_id),
        gradesOf(call, span, id),
      ])
  return {
    id,
    code: p.project.jurisdiction_code,
    name: clean(p.project.name),
    dept: deptOf(latest?.name ?? p.project.name),
    path: latest ? [latest.kan_name, latest.kou_name, latest.moku_name] : [],
    started: p.project.first_year_kind === 'confirmed' ? p.project.first_year : null,
    ended: p.project.last_year_kind === 'confirmed' ? p.project.last_year : null,
    y: Object.fromEntries(p.years.map((y) => [String(y.fiscal_year), { b: y.budget_yen, s: y.settled_yen }])),
    kids: at ? kids.project_years.map((k) => ({ name: clean(k.name), yen: kind === 'initial' ? k.budget_yen : k.settled_yen })) : latestKids(kids.project_years),
    subject,
    sheets,
    ...(at ? {} : { year, kind, cofog, src, ancestors, grades: graded?.grades, gradeSrc: graded?.gradeSrc }),
  }
}

async function gradesOf(call: ApiCall, span: { min: number; max: number }, id: string): Promise<{ grades: NonNullable<ProjectFull['grades']>; gradeSrc: NonNullable<ProjectFull['gradeSrc']> }> {
  const sheets = await readSheetsOfProjects(call, span, [id]).catch(() => [])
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

async function ancestorsOf(call: ApiCall, parentId: string | null): Promise<NonNullable<ProjectFull['ancestors']>> {
  const out: NonNullable<ProjectFull['ancestors']> = []
  for (let id = parentId; id && out.length < 8; ) {
    const x = await call('get_project', { project_id: id }).catch(() => null)
    if (!x) break
    out.unshift({ id, name: clean(x.project.name) })
    id = x.project.parent_project_id
  }
  return out
}

async function sourcesOf(call: ApiCall, years: { fiscal_year: number; initial_expenditure_detail_id: string | null; settlement_expenditure_detail_id: string | null }[]): Promise<NonNullable<ProjectFull['src']>> {
  const lines = years.flatMap((y) => [['b', y.fiscal_year, y.initial_expenditure_detail_id], ['s', y.fiscal_year, y.settlement_expenditure_detail_id]] as const).filter((x): x is readonly ['b' | 's', number, string] => !!x[2])
  const found = await Promise.all(
    lines.map(async ([k, fy, id]) => {
      try {
        const r = await call('get_expenditure_line', { line_id: id, page_size: 1 } as WebOpInput<'get_expenditure_line'>)
        const at = r.locations.find((l) => l.line_id === id && l.source_page != null)
        const origin = r.origins.find((o) => o.origin_id === (at?.origin_id ?? r.line.origin_id))
        return origin ? ([k, fy, at ? `${origin.url}#page=${at.source_page}` : origin.url] as const) : null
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
  for (const y of rows) if ((last.get(y.project_id)?.fiscal_year ?? 0) < y.fiscal_year) last.set(y.project_id, y)
  return [...last.values()]
    .map((y) => {
      const kind: Kind = y.settled_yen != null ? 'settlement' : 'initial'
      return { id: y.project_id, name: clean(y.name), yen: kind === 'settlement' ? y.settled_yen : y.budget_yen, fy: y.fiscal_year, kind }
    })
    .sort((a, b) => (b.yen ?? -1) - (a.yen ?? -1))
}

async function subjectCofog(call: ApiCall, subject: string, y: { initial_expenditure_subject_id: string | null; jurisdiction_code: string; fiscal_year: number }, year: number): Promise<string | null> {
  const r = await call('search_expenditure_subjects', {
    document_kind: subject === y.initial_expenditure_subject_id ? 'initial' : 'settlement',
    fiscal_year: { min: year, max: year },
    where: { jurisdiction_code: { eq: [y.jurisdiction_code] }, subject_id: { eq: [subject] } },
    page_size: 1,
  } as WebOpInput<'search_expenditure_subjects'>)
  return r.subjects[0]?.cofog_code ?? null
}

export async function readProjectOfId(call: ApiCall, id: string, year: number, kind: Kind): Promise<ProjRow | null> {
  const r = await searchYears(call, { fiscal_year: { min: year, max: year }, where: { project_id: { eq: [id] } }, page_size: 1 } as SearchBody)
  return rowsOf(r, kind)[0] ?? null
}

async function webApi<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, init)
  if (!r.ok) throw new Error(`${path} ${r.status}`)
  return (await r.json()) as T
}

export const listPage = (q: ListQuery, token?: string): Promise<ListPage> =>
  webApi('/api/projects', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q, ...(token ? { token } : {}) }) })

export const projectLatest = (id: string): Promise<ProjectFull> => webApi(`/api/projects/${encodeURIComponent(id)}`)

export const fieldSubjects = (code: string, year: number, kind: Kind): Promise<Record<string, string[]>> => webApi(`/api/jurisdictions/${code}/${year}/field-subjects?kind=${kind}`)

export const projectLinks = (code: string, year: number, kind: Kind, detailIds: string[]): Promise<Record<string, string>> =>
  webApi(`/api/jurisdictions/${code}/${year}/project-links?${new URLSearchParams([['kind', kind], ...detailIds.map((id) => ['detail', id])])}`)
