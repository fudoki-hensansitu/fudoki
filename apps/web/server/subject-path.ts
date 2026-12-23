import { idOf, parentOf } from '../resource-name'
import type { ApiCall, WebOpInput, WebOpOutput } from './fudoki-api'

type Printed = { code: string | null; name: string }
export type SubjectPath = { kan: Printed; kou: Printed | null; moku: Printed | null }
type Level = 'kan' | 'kou' | 'moku'
type Node = { name: string; parent_subject: string | null; level: Level; code: string | null; display_name: string }
type Kind = 'initial' | 'settlement'
export type SubjectRef = { subject: string; document_kind: Kind; fiscal_year: { min: number; max: number } }

const MAX_EQ_VALUES = 80

export function pathsIn(nodes: Iterable<Node>): Map<string, SubjectPath> {
  const byName = new Map([...nodes].map((n) => [n.name, n]))
  const out = new Map<string, SubjectPath>()
  for (const n of byName.values()) {
    const chain: Node[] = []
    for (let x: Node | undefined = n; x && chain.length < 3; x = x.parent_subject ? byName.get(x.parent_subject) : undefined) chain.push(x)
    const at = (level: Level) => {
      const x = chain.find((c) => c.level === level)
      return x ? { code: x.code, name: x.display_name } : null
    }
    const kan = at('kan')
    if (kan) out.set(n.name, { kan, kou: at('kou'), moku: at('moku') })
  }
  return out
}

export const namesOf = (p: SubjectPath | undefined): [string | null, string | null, string | null] => [p?.kan.name ?? null, p?.kou?.name ?? null, p?.moku?.name ?? null]

export async function fetchPaths(call: ApiCall, refs: readonly SubjectRef[]): Promise<Map<string, SubjectPath>> {
  const nodes = new Map<string, Node>()
  let wave = refs
  while (wave.length) {
    const groups = new Map<string, { kind: Kind; years: SubjectRef['fiscal_year']; parent: string; ids: Set<string> }>()
    for (const r of wave) {
      if (nodes.has(r.subject)) continue
      const parent = parentOf(r.subject)
      const key = `${r.document_kind}:${r.fiscal_year.min}:${r.fiscal_year.max}:${parent}`
      ;(groups.get(key) ?? groups.set(key, { kind: r.document_kind, years: r.fiscal_year, parent, ids: new Set() }).get(key)!).ids.add(idOf(r.subject))
    }
    const found = await Promise.all(
      [...groups.values()].flatMap(({ kind, years, parent, ids }) => {
        const all = [...ids]
        return Array.from({ length: Math.ceil(all.length / MAX_EQ_VALUES) }, (_, i) => all.slice(i * MAX_EQ_VALUES, (i + 1) * MAX_EQ_VALUES)).map((chunk) =>
          call('search_expenditure_subjects', { parent, document_kind: kind, fiscal_year: years, where: { subject_id: { eq: chunk } }, page_size: chunk.length } as WebOpInput<'search_expenditure_subjects'>).then((r) =>
            r.subjects.map((s) => ({ s, kind, years }))
          )
        )
      })
    )
    const next: SubjectRef[] = []
    for (const { s, kind, years } of found.flat()) {
      nodes.set(s.name, s)
      if (s.parent_subject && !nodes.has(s.parent_subject)) next.push({ subject: s.parent_subject, document_kind: kind, fiscal_year: years })
    }
    wave = next
  }
  const paths = pathsIn(nodes.values())
  return new Map(refs.flatMap((r) => (paths.has(r.subject) ? [[r.subject, paths.get(r.subject)!] as const] : [])))
}

export type Expenditure = WebOpOutput<'get_expenditure'>

export async function fetchExpenditures(call: ApiCall, names: Iterable<string>): Promise<Map<string, Expenditure>> {
  const unique = [...new Set(names)]
  const found = await Promise.all(unique.map((name) => call('get_expenditure', { name }).catch(() => null)))
  return new Map(unique.flatMap((name, i) => (found[i] ? [[name, found[i]] as const] : [])))
}

export type Jurisdiction = WebOpOutput<'get_jurisdiction'>

export async function fetchJurisdictions(call: ApiCall, names: Iterable<string>): Promise<Map<string, Jurisdiction>> {
  const unique = [...new Set(names)]
  const found = await Promise.all(unique.map((name) => call('get_jurisdiction', { name }).catch(() => null)))
  return new Map(unique.flatMap((name, i) => (found[i] ? [[name, found[i]] as const] : [])))
}
