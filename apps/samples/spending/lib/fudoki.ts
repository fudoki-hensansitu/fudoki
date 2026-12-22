export type Kind = 'initial' | 'settlement'

export type Snapshot = {
  code: string
  name: string
  pop: number
  year: number
  kinds: Record<string, Kind>
  years: Record<string, { kind: Kind; total: number; kan: Kan[] }>
}

export type Moku = { id: string; name: string; yen: number }
export type Kan = { name: string; yen: number; kou: { name: string; yen: number; moku: Moku[] }[] }

export type TownEntry = { code: string; name: string; prefecture: string; kind: string; path: string }

export type Row = { id: string; name: string; yen: number; items: { id: string; name: string; yen: number }[] }

export function yearView(d: Snapshot) {
  const y = d.years[String(d.year)]!
  const byYen = (a: { yen: number }, b: { yen: number }) => b.yen - a.yen
  const rows: Row[] = y.kan
    .map((k, i) => ({ id: String(i), name: k.name, yen: k.yen, items: k.kou.flatMap((o) => o.moku).filter((m) => m.yen > 0).sort(byYen) }))
    .filter((k) => k.yen > 0)
    .sort(byYen)
  return { year: d.year, total: y.total, rows, word: y.kind === 'settlement' ? ('決算' as const) : ('予算' as const) }
}
export type YearView = ReturnType<typeof yearView>

export const yearsOf = (d: Snapshot) => Object.keys(d.kinds).map(Number).sort((a, b) => a - b)

export function apportion(weights: number[], sum: number) {
  const whole = weights.reduce((a, b) => a + b, 0)
  const raw = weights.map((w) => (whole > 0 ? (w / whole) * sum : 0))
  const parts = raw.map(Math.floor)
  const rest = sum - parts.reduce((a, b) => a + b, 0)
  raw
    .map((r, i) => [r - Math.floor(r), i] as const)
    .sort((a, b) => b[0] - a[0])
    .slice(0, Math.max(0, rest))
    .forEach(([, i]) => parts[i]!++)
  return parts
}

export function perHeadParts(rows: { yen: number }[], total: number, pop: number) {
  const sum = Math.round(total / pop)
  return { sum, parts: apportion(rows.map((r) => r.yen), sum) }
}

export function withUnits(yen: number): string {
  const units = ['', '万', '億', '兆']
  let n = Math.max(0, Math.floor(yen))
  const parts: string[] = []
  for (let i = 0; n > 0 && i < units.length; i++) {
    const g = i === units.length - 1 ? n : n % 10000
    if (g) parts.unshift(`${g.toLocaleString('ja-JP')}${units[i]}`)
    n = i === units.length - 1 ? 0 : Math.floor(n / 10000)
  }
  return parts.join('') || '0'
}

const currentFiscalYear = (now: Date) => {
  const jst = new Date(now.getTime() + 9 * 3600_000)
  return jst.getUTCMonth() < 3 ? jst.getUTCFullYear() - 1 : jst.getUTCFullYear()
}

export const reiwa = (year: number) => (year >= 2019 ? `R${year - 2018}年度` : `${year}年度`)

export function yearName(year: number, now = new Date()): string {
  const diff = currentFiscalYear(now) - year
  return diff === 0 ? '今年度' : diff === 1 ? '昨年度' : diff === 2 ? '一昨年度' : diff === -1 ? '来年度' : reiwa(year)
}

export const withCheckDigit = (five: string) => {
  const r = [...five].reduce((s, d, i) => s + Number(d) * (6 - i), 0) % 11
  return `${five}${r === 0 ? 1 : (11 - r) % 10}`
}

export const pageTitle = (name: string, year: number) => `${name}の1人あたりのレシート（${reiwa(year)}）｜風土記`

export const FUDOKI_ORIGIN = 'https://fudoki.dev'
export const SITE_ORIGIN = FUDOKI_ORIGIN
export const BASE = '/spending'
