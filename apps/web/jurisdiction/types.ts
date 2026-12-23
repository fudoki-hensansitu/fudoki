import type { RevenueCategory } from '@fudoki/fiscal/codes'
import type { Vision } from './visions'

export interface Line {
  id: string
  name: string
  yen: number
  amountMissing?: true
  src?: string
}

export interface Setsu {
  name: string
  yen: number
  legalSetsu?: string
  src?: string
  detailId?: string
  amountMissing?: true
}

export interface Moku extends Line {
  setsu: Setsu[]
  projects?: Setsu[]
  path?: [string | null, string | null]
}

export interface MokuBreakdowns {
  setsu: Record<string, Setsu[]>
  projects: Record<string, Setsu[]>
}

export interface Kou extends Line {
  moku: Moku[]
}

export interface Drill {
  kan: Line
  kou: Kou[]
}

export type FlowDepth = 'kou' | 'moku' | 'setsu'

export interface RevenueDrill extends Drill {
  kan: Line & { category: RevenueCategory | null }
}

export interface RevenueFlow {
  total: number
  drills: RevenueDrill[]
}

export interface PageFlow {
  year: number
  phase: 'initial' | 'settlement'
  account: string
  drills: Drill[]
  loose: Moku[]
  revenue: RevenueFlow | null
}

export interface Project extends Line {
  kanName: string
  kouName: string | null
  domain: string
  prevYen: number | null
}

export interface YearTotal {
  year: number
  yen: number
  kan: Line[]
}

export interface BudgetTotal {
  year: number
  yen: number
  amountMissing?: true
  kan: Line[]
  divisions: { id: string; yen: number; amountMissing?: true }[]
  projects: Project[]
}

export interface Population {
  people: number
  asOf: string
}

export const formatPeople = (people: number) => (people >= 1e4 ? `${(people / 1e4).toFixed(1)}万人` : `${people.toLocaleString('ja-JP')}人`)

export const formatAsOf = (asOf: string) => asOf.replace(/^(\d+)-0?(\d+)-0?(\d+)$/, '$1年$2月$3日')

export interface LocalFinance {
  year: number
  expenditureTotal: number | null
  standardFiscalScale: number | null
  realBalance: number | null
  realBalanceRatio: number | null
  currentBalanceRatio: number | null
  fiscalCapabilityIndex: number | null
  realDeficitRatio: number | null
  consolidatedRealDeficitRatio: number | null
  realDebtServiceRatio: number | null
  futureBurdenRatio: number | null
  personnel: number | null
  socialAssistance: number | null
  debtService: number | null
  localBondBalance: number | null
  fundBalance: number | null
  fiscalAdjustmentFund: number | null
  debtReductionFund: number | null
  specifiedPurposeFund: number | null
}

export interface PageData {
  code: string
  name: string
  prefecture: string
  path: string
  prefecturePath: string | null
  prefectureLogo?: string
  emblem: { src: string } | null
  neighbors: { code: string; name: string; path: string; logo?: string }[]
  officialUrl: string | null
  population: Population | null
  settlementYears: number[]
  budgetYears: number[]
  initialYears: number[]
  headline?: Headline
  vision?: Vision | null
  finance?: LocalFinance[]
}

export type { RevenueCategory }

export interface RevenueDoc {
  year: number
  kind: 'initial' | 'settlement'
  total: number
  kan: { name: string; yen: number | null; category: RevenueCategory | null; page: number | null }[]
  origin: { title: string; url: string } | null
}

export interface Headline {
  settlement?: { year: number; yen: number; kan: { name: string; yen: number }[] }
  budget?: { year: number; yen: number }
}

export const appPageYears = (d: { settlementYears: number[]; budgetYears: number[] }) =>
  [...new Set([...d.settlementYears, ...d.budgetYears])].sort((a, b) => b - a).slice(0, 3)

export type PageTab = 'overview' | 'projects' | 'money' | 'settled'
export type YearTab = Exclude<PageTab, 'overview'>
export const TAB_SLUGS = { projects: 'projects', money: 'budget', settled: 'settlement' } as const satisfies Record<YearTab, string>
export const TAB_LABELS: Record<YearTab, string> = { projects: '事業', money: '予算', settled: '決算' }
export const FINANCE_SLUG = 'finance'
export const hasDocument = (d: { settlementYears: number[]; initialYears: number[] }, year: number, kind: 'initial' | 'settlement') => (kind === 'initial' ? d.initialYears : d.settlementYears).includes(year)

export const currentFiscalYear = (now = new Date()) => (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1)

export function yearName(year: number, now = new Date()): string {
  const diff = currentFiscalYear(now) - year
  return diff === 0 ? '今年度' : diff === 1 ? '昨年度' : diff === 2 ? '一昨年度' : diff === -1 ? '来年度' : reiwa(year)
}

export const reiwa = (year: number) => (year >= 2019 ? `R${year - 2018}年度` : `${year}年度`)

export function formatYen(yen: number): string {
  if (Math.abs(yen) < 1e4) return `${Math.round(yen).toLocaleString('ja-JP')}円`
  if (yen >= 1e8) return `${(yen / 1e8).toLocaleString('ja-JP', { maximumFractionDigits: yen >= 1e10 ? 0 : 1 })}億円`
  return `${Math.round(yen / 1e4).toLocaleString('ja-JP')}万円`
}

export const changePct = (now: number, prev: number | null | undefined) => (prev ? ((now - prev) / prev) * 100 : null)

export function kanChanges(years: YearTotal[]): { name: string; pct: number }[] {
  const latest = years.at(-1)
  if (!latest) return []
  const previous = years.find((year) => year.year === latest.year - 1)
  if (!previous) return []
  return latest.kan.flatMap((kan) => {
    const pct = changePct(kan.yen, previous.kan.find((p) => p.name === kan.name)?.yen)
    return pct === null ? [] : [{ name: kan.name, pct: Math.round(pct * 10) / 10 }]
  })
}

export function formatShare(yen: number, base: number, missing?: boolean): string | null {
  if (missing || !(base > 0)) return null
  const pct = (Math.max(0, yen) / base) * 100
  if (pct === 0) return '0%'
  if (pct < 0.1) return '<0.1%'
  if (pct < 0.95) return `${pct.toFixed(1)}%`
  return `${Math.round(pct)}%`
}

export type JurisdictionKind = '都道府県' | '区' | '市' | '町村'

export function jurisdictionKind(code: string, name: string): JurisdictionKind {
  if (code.slice(2, 5) === '000') return '都道府県'
  if (name.endsWith('区')) return '区'
  if (name.endsWith('市')) return '市'
  return '町村'
}

export const largestFirst = (lines: { name: string; yen: number }[]) => lines.filter((l) => l.yen > 0).map((l) => ({ name: l.name, yen: l.yen })).sort((a, b) => b.yen - a.yen)
