import { largestFirst, type Drill, type RevenueDoc } from '../types'

export type Tone = 'in' | 'out' | 'rest'
export type Node = { id: string; label: string; yen: number; tone: Tone; base?: number }

export type IncomeFlowData = {
  words: [string, string]
  revenue: number
  expenditure: number
  incoming: Node[]
  outgoing: Node[]
  perIn: { label: string; yen: number } | null
  perOut: { label: string; yen: number } | null
}

export function taxPerResident(revenue: Drill[] | undefined, tax: number, pop: number): { label: string; yen: number } | null {
  if (!pop) return null
  const resident = residentTax(revenue)
  if (resident && resident > 0) return { label: '1人あたりの住民税', yen: resident / pop }
  return tax > 0 ? { label: '1人あたりの税金', yen: tax / pop } : null
}

function residentTax(revenue: Drill[] | undefined): number | null {
  const kou = revenue?.flatMap((k) => k.kou).find((o) => /(区|市町村|市|町|村)民税$/.test(o.name) && !o.amountMissing)
  if (!kou) return null
  const personal = kou.moku.flatMap((m) => (m.name.includes('個人') ? [m.yen] : m.setsu.filter((x) => x.name.includes('個人') && !x.amountMissing).map((x) => x.yen)))
  return personal.length ? personal.reduce((a, v) => a + v, 0) : kou.yen
}

function topOf(lines: { name: string; yen: number }[], rest: string) {
  const sorted = largestFirst(lines)
  const shown = sorted.length > 8 ? sorted.slice(0, 7) : sorted
  const others = sorted.slice(shown.length).reduce((s, l) => s + l.yen, 0)
  return [...shown.map((l) => ({ id: l.name, label: l.name, yen: l.yen })), ...(others > 0 ? [{ id: 'others', label: rest, yen: others }] : [])]
}

export function incomeFlowOf({ doc, revenue, phase, expTotal, spending, pop }: {
  doc: RevenueDoc
  revenue?: Drill[]
  phase: 'initial' | 'settlement'
  expTotal: number
  spending: { name: string; yen: number }[]
  pop: number
}): IncomeFlowData {
  const words: [string, string] = phase === 'initial' ? ['入る', '使う'] : ['入った', '使った']
  const kan = doc.kan.filter((k): k is typeof k & { yen: number } => k.yen != null && k.yen > 0)
  const incoming: Node[] = topOf(kan, 'ほかの収入').map((k) => ({ ...k, tone: 'in' as const, base: doc.total }))
  const outgoing: Node[] = topOf(spending, 'ほかの支出').map((k) => ({ ...k, tone: 'out' as const, base: expTotal }))
  const rest = doc.total - expTotal
  if (rest > 0) outgoing.push({ id: 'rest', label: '翌年度へ繰り越すお金など', yen: rest, tone: 'rest' })
  const tax = kan.reduce((s, k) => s + (k.category === 'local_tax' ? k.yen : 0), 0)
  const perIn = taxPerResident(revenue, tax, pop)
  return { words, revenue: doc.total, expenditure: expTotal, incoming, outgoing, perIn, perOut: pop ? { label: '1人あたり', yen: expTotal / pop } : null }
}
