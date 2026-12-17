import { frameOf, OTHER_FRAME } from '../jurisdiction/domains'
import { listQuery, type Kan, type YearData, type Snapshot } from '../jurisdiction/app/data'
import { listKey, readListPage } from '../jurisdiction/app/api'
import type { Env } from './env'
import { apiCall, cofogCodeOf, type WebOpInput, type WebOpOutput } from './fudoki-api'
import { pathsIn, type SubjectPath } from './subject-path'
import { idOf } from '../../../packages/fiscal/names'
import { loadAccountTotals, shownSettlementYears, type CatalogEntry } from './jurisdiction'
import { appPageYears, type PageTab } from '../jurisdiction/types'
import { jurisdictionPath } from '../jurisdiction/path'

const ACCOUNT = '一般会計'

type SubjectBody = WebOpInput<'search_expenditure_subjects'>

type Kind = 'initial' | 'settlement'

type TreeSubject = WebOpOutput<'search_expenditure_subjects'>['subjects'][number]
const codeNumber = (c: string | null | undefined) => (c != null && c !== '' && Number.isFinite(Number(c)) ? Number(c) : Number.MAX_SAFE_INTEGER)
const bySubjectCode = (paths: Map<string, SubjectPath>) => (a: TreeSubject, b: TreeSubject) => {
  const x = paths.get(a.name)
  const y = paths.get(b.name)
  return codeNumber(x?.kan.code) - codeNumber(y?.kan.code) || codeNumber(x?.kou?.code) - codeNumber(y?.kou?.code) || codeNumber(x?.moku?.code) - codeNumber(y?.moku?.code)
}

async function all<R extends { next_page_token?: string | null }, T>(page: (token?: string) => Promise<R>, rows: (r: R) => T[]): Promise<{ rows: T[]; last: R | undefined }> {
  const out: T[] = []
  let token: string | undefined
  let last: R | undefined
  do {
    last = await page(token)
    out.push(...rows(last))
    token = last.next_page_token ?? undefined
  } while (token)
  return { rows: out, last }
}

export async function subjectsOf(env: Env, code: string, year: number, kind: Kind) {
  const origins: WebOpOutput<'search_expenditure_subjects'>['origins'] = []
  const { rows } = await all(
    (token) => apiCall(env)('search_expenditure_subjects', { parent: `jurisdictions/${code}/expenditures/-`, document_kind: kind, fiscal_year: { min: year, max: year }, where: { account_name: { eq: [ACCOUNT] } }, page_size: 1000, ...(token ? { page_token: token } : {}) } as SubjectBody),
    (r) => {
      origins.push(...r.origins)
      return r.subjects
    },
  )
  return { rows, origins }
}

const fieldOf = (cofog: string | null | undefined) => ((cofog ? frameOf(cofog) : undefined) ?? OTHER_FRAME).id
const short = (id: string) => id.slice(0, 12)

export function yearTabPath(entry: CatalogEntry, year: number, kind: Kind): string | null {
  if (shownSettlementYears(entry.settlementYears).length === 0) return null
  if (!appYears(entry).some((y) => y.year === year)) return null
  if (!(kind === 'initial' ? entry.initialYears : entry.settlementYears).includes(year)) return null
  return `${jurisdictionPath(entry.code)}/${year}/${kind === 'initial' ? 'budget' : 'settlement'}`
}

export function appYears(entry: Pick<CatalogEntry, 'initialYears' | 'settlementYears'>): { year: number; kind: Kind }[] {
  const settled = shownSettlementYears(entry.settlementYears)
  const last = Math.max(0, ...settled)
  const years = appPageYears({ settlementYears: settled, budgetYears: entry.initialYears.filter((y) => y > last) })
  return years.map((year) => ({ year, kind: year > last ? 'initial' : 'settlement' }))
}

export function subjectTree(subjects: readonly TreeSubject[]) {
  const rows = [...subjects].sort(bySubjectCode(pathsIn(subjects)))
  const kan: Kan[] = []
  const fields: Record<string, number> = {}
  const fieldSubjects: Record<string, string[]> = {}
  const looseMoku: YearData['looseMoku'] = []
  const kanById = new Map<string, Kan>()
  const kouById = new Map<string, Kan['kou'][number]>()
  for (const r of (['kan', 'kou', 'moku'] as const).flatMap((level) => rows.filter((x) => x.level === level))) {
    const yen = r.amount_yen
    const cofog = cofogCodeOf(r)
    if (r.is_leaf) (fieldSubjects[fieldOf(cofog)] ??= []).push(idOf(r.name))
    if (r.level === 'kan') {
      const k: Kan = { name: r.display_name, yen, kou: [] }
      kan.push(k)
      kanById.set(r.name, k)
    } else if (r.level === 'kou') {
      const o = { name: r.display_name, yen, moku: [] }
      kanById.get(r.parent_subject)?.kou.push(o)
      kouById.set(r.name, o)
      if (r.is_leaf) {
        const field = fieldOf(cofog)
        fields[field] = (fields[field] ?? 0) + yen
      }
    } else if (r.level === 'moku') {
      const field = fieldOf(cofog)
      const kou = kouById.get(r.parent_subject)
      ;(kou?.moku ?? looseMoku).push({ id: idOf(r.name), name: r.display_name, yen, field, cofog })
      fields[field] = (fields[field] ?? 0) + yen
    }
  }
  return { kan, fields, fieldSubjects, looseMoku }
}

function yearDataOf(rows0: { rows: SubjectRows; kind: Kind; origin: string | null; originTitle: string | null }): YearData {
  const { kan, fields, fieldSubjects, looseMoku } = subjectTree(rows0.rows)
  return { kind: rows0.kind, kan, total: kan.reduce((s, k) => s + k.yen, 0), fields, fieldSubjects, looseMoku, origin: rows0.origin, originTitle: rows0.originTitle }
}
type SubjectRows = Awaited<ReturnType<typeof subjectsOf>>['rows']

export async function loadYearSnapshot(env: Env, entry: CatalogEntry, year: number, opt: { tab?: PageTab } = {}): Promise<Snapshot> {
  const { tab } = opt
  const years = appYears(entry)
  const me = years.find((y) => y.year === year)
  if (!me) throw new Error(`頁に無い年度: ${year}`)
  const prev = years.find((y) => y.year === year - 1)
  const has = (k: Kind) => (k === 'initial' ? entry.initialYears : entry.settlementYears).includes(year)
  const docKind: Kind = tab === 'money' && has('initial') ? 'initial' : tab === 'settled' && has('settlement') ? 'settlement' : me.kind
  const queryOf = (k: Kind) => listQuery({ code: entry.code, year, years: { [year]: { kind: k } as YearData }, prev: undefined }, 'all')
  const subjectsAs = (k: Kind) =>
    subjectsOf(env, entry.code, year, k).then((r) => {
      const origin = r.origins.find((o) => o.origin_id === r.rows[0]?.origin_id)
      return { kind: k, rows: r.rows, origin: origin?.url ?? null, originTitle: origin?.title ?? null }
    })
  const fallback: Kind | undefined = tab === 'projects' && me.kind === 'settlement' && has('initial') ? 'initial' : undefined
  const projectPage = tab === 'projects'
    ? Promise.all([readListPage(apiCall(env), queryOf(docKind)), fallback ? readListPage(apiCall(env), queryOf(fallback)).catch(() => undefined) : undefined]).then(([own, alt]) =>
        own.rows.length === 0 && alt && alt.rows.length > 0 ? { kind: fallback!, page: alt } : { kind: docKind, page: own },
      )
    : Promise.resolve(undefined)
  const ownSubjects = subjectsAs(docKind)
  ownSubjects.catch(() => undefined)
  const accounts = entry.accounts?.[docKind]?.[String(year)] ?? []
  const wantAccounts = tab !== undefined && accounts.length > 1
  const [projects, accountTotals] = await Promise.all([
    projectPage,
    wantAccounts ? loadAccountTotals(env, entry.code, year, docKind, accounts) : Promise.resolve(undefined),
  ])
  const subjects = await (projects && projects.kind !== docKind ? subjectsAs(projects.kind) : ownSubjects)
  const allPage = projects?.page
  const allQuery = queryOf(subjects.kind)
  const snapshot: Snapshot = {
    code: entry.code,
    name: entry.name,
    pop: entry.population?.people ?? 0,
    year,
    kinds: { ...Object.fromEntries(years.map((y) => [String(y.year), y.kind])), [String(year)]: subjects.kind },
    years: { [year]: yearDataOf(subjects) },
    ...(prev ? { prev: { year: prev.year, kind: prev.kind } } : {}),
    ...(accountTotals && subjects.kind === docKind ? { accounts: accountTotals } : {}),
    ...(allPage ? { hasProjects: allPage.rows.length > 0, lists: { [listKey(allQuery)]: allPage } } : { lists: {} }),
  }
  return snapshot
}

export async function loadFieldSubjects(env: Env, code: string, year: number, kind: Kind): Promise<YearData['fieldSubjects']> {
  const r = await subjectsOf(env, code, year, kind)
  const out: YearData['fieldSubjects'] = {}
  for (const s of r.rows) if (s.is_leaf) (out[fieldOf(cofogCodeOf(s))] ??= []).push(idOf(s.name))
  return out
}
