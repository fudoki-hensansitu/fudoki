import { frameOf, OTHER_FRAME } from '../jurisdiction/domains'
import type { DocumentKind } from './jurisdiction'
import type { Env } from './env'
import { apiCall, cofogCodeOf, type WebOpInput, type WebOpOutput } from './fudoki-api'
import { idOf, jurisdictionCodeOf, parentOf } from '../../../packages/fiscal/names'

const MAX_EQ_VALUES = 80

export type FieldTotals = { total: number; fields: Record<string, number> }

const ACCOUNT = '一般会計'

export async function loadFieldTotals(env: Env, year: number, kind: DocumentKind = 'settlement'): Promise<Map<string, FieldTotals>> {
  const call = apiCall(env)
  const totals = new Map<string, number>()
  const ids: string[] = []
  let token: string | undefined
  do {
    const r = await call('list_expenditures', { parent: 'jurisdictions/-', fiscal_year: year, document_kind: kind, account_name: ACCOUNT, page_size: 1000, ...(token ? { page_token: token } : {}) })
    for (const e of r.expenditures) {
      if (e.total_yen <= 0) continue
      totals.set(jurisdictionCodeOf(e.name), e.total_yen)
      ids.push(idOf(e.name))
    }
    token = r.next_page_token ?? undefined
  } while (token)
  const fields = new Map<string, Record<string, number>>()
  const chunks = Array.from({ length: Math.ceil(ids.length / MAX_EQ_VALUES) }, (_, i) => ids.slice(i * MAX_EQ_VALUES, (i + 1) * MAX_EQ_VALUES))
  const pages = await Promise.all(
    chunks.map(async (chunk) => {
      const subjects: WebOpOutput<'search_expenditure_subjects'>['subjects'] = []
      let next: string | undefined
      do {
        const r = await call('search_expenditure_subjects', {
          document_kind: kind,
          fiscal_year: { min: year, max: year },
          where: { expenditure_id: { eq: chunk }, is_leaf: { eq: true }, cofog_code: { is_null: false } },
          page_size: 1000,
          ...(next ? { page_token: next } : {}),
        } as WebOpInput<'search_expenditure_subjects'>)
        subjects.push(...r.subjects)
        next = r.next_page_token ?? undefined
      } while (next)
      return subjects
    })
  )
  for (const s of pages.flat()) {
    const cofog = cofogCodeOf(s)
    const code = jurisdictionCodeOf(parentOf(s.name))
    if (!s.amount_yen || !cofog || !totals.has(code)) continue
    const id = (frameOf(cofog.split('.')[0]!) ?? OTHER_FRAME).id
    const f = fields.get(code) ?? {}
    f[id] = (f[id] ?? 0) + s.amount_yen
    fields.set(code, f)
  }
  const out = new Map<string, FieldTotals>()
  for (const [code, total] of totals) {
    const f = { ...fields.get(code) }
    const classified = Object.entries(f).reduce((sum, [id, yen]) => (id === OTHER_FRAME.id ? sum : sum + yen), 0)
    const other = total - classified
    if (other) f[OTHER_FRAME.id] = other
    else delete f[OTHER_FRAME.id]
    out.set(code, { total, fields: f })
  }
  return out
}
