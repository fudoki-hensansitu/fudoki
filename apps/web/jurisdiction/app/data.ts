import { DOMAIN_FRAMES, OTHER_FRAME, type DomainFrame } from '../domains'
import { listKey, type ListPage, type ListQuery, type ProjRow, type ProjectFull } from './api'

export type { ProjRow as Proj } from './api'
export type DirectionCode = 'new' | 'expand' | 'keep' | 'statutory' | 'as_planned' | 'improve' | 'resize' | 'reduce' | 'merge' | 'complete' | 'end' | 'consider_end'
export type Sheet = { id: string; resource: string; fy: number; name: string; grade: 'A' | 'B' | 'C' | 'D' | null; dir: string | null; dc: DirectionCode | null; dl: string | null; div: string | null; acct: string; b: number | null; s: number | null; projects: string[]; url: string; origin: string; page: number }
export type Kan = { name: string; yen: number; kou: { name: string; yen: number; moku: { id: string; name: string; yen: number; field: string; cofog: string | null }[] }[] }
export type YearData = {
  kind: 'initial' | 'settlement'
  kan: Kan[]
  total: number
  fields: Record<string, number>
  fieldSubjects: Record<string, string[]>
  looseMoku: Kan['kou'][number]['moku']
  origin: string | null
  originTitle: string | null
}
export type AccountTotal = { name: string; yen: number; amountMissing?: true }
export type Snapshot = {
  code: string
  name: string
  pop: number
  year: number
  kinds: Record<string, YearData['kind']>
  years: Record<string, YearData>
  prev?: { year: number; kind: YearData['kind'] }
  accounts?: AccountTotal[]
  hasProjects?: boolean
  lists: Record<string, ListPage>
}

export type Field = DomainFrame & { yen: number }

const byYenOtherLast = (a: Field, b: Field) => Number(a.id === 'other') - Number(b.id === 'other') || b.yen - a.yen

export function listQuery(d: Pick<Snapshot, 'code' | 'year' | 'years' | 'prev'>, filter: ListQuery['filter'], opt: { subjects?: string[]; cofog?: string[]; q?: string } = {}): ListQuery {
  const kind = d.years[String(d.year)]?.kind ?? 'settlement'
  const prevKind = d.prev?.kind
  return { code: d.code, year: d.year, kind, filter, ...(filter === 'ended' && prevKind ? { prevKind } : {}), ...opt }
}

export type YearView = ReturnType<typeof yearView>

export function yearView(d: Snapshot, prevFieldSubjects?: Record<string, string[]>) {
  const year = d.year
  const ys = String(year)
  const hasPrev = !!d.prev
  const y = d.years[ys]!
  const fields: Field[] = [...DOMAIN_FRAMES, OTHER_FRAME].map((f) => ({ ...f, yen: y.fields[f.id] ?? 0 })).filter((f) => f.yen > 0).sort(byYenOtherLast)
  const bySubject = (fs: Record<string, string[]>) => new Map(Object.entries(fs).flatMap(([f, ids]) => ids.map((id) => [id, f] as const)))
  const fieldBySubject = bySubject(y.fieldSubjects)
  const prevFieldBySubject = prevFieldSubjects ? bySubject(prevFieldSubjects) : undefined
  const page = (filter: ListQuery['filter']) => d.lists[listKey(listQuery(d, filter))]
  const mokuRows: ProjRow[] = y.kan
    .flatMap((k) => k.kou.flatMap((o) => o.moku.map((m) => ({ id: `moku:${m.id}`, fy: year, name: m.name, dept: null, path: [k.name, o.name, m.name], subject: m.id, yen: m.yen, started: null, ended: null, details: [] }))))
    .sort((a, b) => b.yen - a.yen)
  const isNew = (p: Pick<ProjRow, 'started'>) => p.started === year
  const isEnded = (p: Pick<ProjRow, 'ended'>) => p.ended === year - 1
  return {
    year,
    total: y.total,
    origin: y.origin,
    originTitle: y.originTitle,
    fields,
    fieldOf: (p: Pick<ProjRow, 'subject'>) => (p.subject ? (fieldBySubject.get(p.subject) ?? prevFieldBySubject?.get(p.subject)) : undefined) ?? OTHER_FRAME.id,
    subjectsOf: (field: string) => y.fieldSubjects[field] ?? [],
    query: (filter: ListQuery['filter'], opt?: { subjects?: string[]; cofog?: string[]; q?: string }) => listQuery(d, filter, opt),
    page,
    hasProjects: d.hasProjects,
    mokuRows,
    isNew,
    isEnded,
    kind: y.kind,
    hasPrev,
    comparable: hasPrev && !!d.hasProjects,
    word: y.kind === 'settlement' ? '決算' : '予算',
    label: (year: number) => (d.kinds[String(year)] === 'settlement' ? '決算' : '当初予算'),
  }
}

export const DIRECTION_ICONS: Record<DirectionCode, string> = {
  new: 'new',
  expand: 'up',
  keep: 'keep',
  statutory: 'law',
  as_planned: 'plan',
  improve: 'fix',
  resize: 'size',
  reduce: 'cut',
  merge: 'join',
  complete: 'done',
  end: 'stop',
  consider_end: 'maybe',
}

export function directionOf(s: Pick<Sheet, 'dc' | 'dl'>): { code: DirectionCode; icon: string; label: string } | undefined {
  return s.dc ? { code: s.dc, icon: DIRECTION_ICONS[s.dc], label: s.dl ?? '' } : undefined
}

