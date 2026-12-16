import type { ApiCall, WebOpInput, WebOpOutput } from './fudoki-api'

type Printed = { code: string | null; name: string }
export type SubjectPath = { kan: Printed; kou: Printed | null; moku: Printed | null }
type Level = 'kan' | 'kou' | 'moku'
type Node = { subject_id: string; parent_subject_id: string | null; level: Level; code: string | null; name: string }
type Kind = 'initial' | 'settlement'
export type SubjectRef = { subject_id: string; document_kind: Kind; fiscal_year: { min: number; max: number } }

const MAX_EQ_VALUES = 100

export function pathsIn(nodes: Iterable<Node>): Map<string, SubjectPath> {
  const byId = new Map([...nodes].map((n) => [n.subject_id, n]))
  const out = new Map<string, SubjectPath>()
  for (const n of byId.values()) {
    const chain: Node[] = []
    for (let x: Node | undefined = n; x && chain.length < 3; x = x.parent_subject_id ? byId.get(x.parent_subject_id) : undefined) chain.push(x)
    const at = (level: Level) => {
      const x = chain.find((c) => c.level === level)
      return x ? { code: x.code, name: x.name } : null
    }
    const kan = at('kan')
    if (kan) out.set(n.subject_id, { kan, kou: at('kou'), moku: at('moku') })
  }
  return out
}

export const namesOf = (p: SubjectPath | undefined): [string | null, string | null, string | null] => [p?.kan.name ?? null, p?.kou?.name ?? null, p?.moku?.name ?? null]

export async function fetchPaths(call: ApiCall, refs: readonly SubjectRef[]): Promise<Map<string, SubjectPath & { expenditure_id: string }>> {
  const nodes = new Map<string, Node & { expenditure_id: string }>()
  let wave = refs
  while (wave.length) {
    const groups = new Map<string, { kind: Kind; years: SubjectRef['fiscal_year']; ids: Set<string> }>()
    for (const r of wave) {
      if (nodes.has(r.subject_id)) continue
      const key = `${r.document_kind}:${r.fiscal_year.min}:${r.fiscal_year.max}`
      ;(groups.get(key) ?? groups.set(key, { kind: r.document_kind, years: r.fiscal_year, ids: new Set() }).get(key)!).ids.add(r.subject_id)
    }
    const found = await Promise.all(
      [...groups.values()].flatMap(({ kind, years, ids }) => {
        const all = [...ids]
        return Array.from({ length: Math.ceil(all.length / MAX_EQ_VALUES) }, (_, i) => all.slice(i * MAX_EQ_VALUES, (i + 1) * MAX_EQ_VALUES)).map((chunk) =>
          call('search_expenditure_subjects', { document_kind: kind, fiscal_year: years, where: { subject_id: { eq: chunk } }, page_size: chunk.length } as WebOpInput<'search_expenditure_subjects'>).then((r) =>
            r.subjects.map((s) => ({ s, kind, years }))
          )
        )
      })
    )
    const next: SubjectRef[] = []
    for (const { s, kind, years } of found.flat()) {
      nodes.set(s.subject_id, s)
      if (s.parent_subject_id && !nodes.has(s.parent_subject_id)) next.push({ subject_id: s.parent_subject_id, document_kind: kind, fiscal_year: years })
    }
    wave = next
  }
  const paths = pathsIn(nodes.values())
  const out = new Map<string, SubjectPath & { expenditure_id: string }>()
  for (const r of refs) {
    const p = paths.get(r.subject_id)
    if (p) out.set(r.subject_id, { ...p, expenditure_id: nodes.get(r.subject_id)!.expenditure_id })
  }
  return out
}

export type Expenditure = WebOpOutput<'get_expenditure'>

export async function fetchExpenditures(call: ApiCall, ids: Iterable<string>): Promise<Map<string, Expenditure>> {
  const unique = [...new Set(ids)]
  const found = await Promise.all(unique.map((id) => call('get_expenditure', { expenditure_id: id }).catch(() => null)))
  return new Map(unique.flatMap((id, i) => (found[i] ? [[id, found[i]] as const] : [])))
}
