import { frameOf, OTHER_FRAME } from '../jurisdiction/domains'
import type { DocumentKind } from './jurisdiction'
import type { Env } from './env'
import { apiCall, cofogCodeOf, type WebOpInput } from './fudoki-api'

export type FieldTotals = { total: number; fields: Record<string, number> }

const ACCOUNT = '一般会計'

export async function loadFieldTotals(env: Env, year: number, kind: DocumentKind = 'settlement'): Promise<Map<string, FieldTotals>> {
  const call = apiCall(env)
  const totals = new Map<string, number>()
  const codeOf = new Map<string, string>()
  let token: string | undefined
  do {
    const r = await call('list_expenditures', { jurisdiction_code: '-', fiscal_year: year, document_kind: kind, account_name: ACCOUNT, page_size: 1000, ...(token ? { page_token: token } : {}) })
    for (const e of r.expenditures) {
      if (e.total_yen <= 0) continue
      totals.set(e.jurisdiction_code, e.total_yen)
      codeOf.set(e.expenditure_id, e.jurisdiction_code)
    }
    token = r.next_page_token ?? undefined
  } while (token)
  const fields = new Map<string, Record<string, number>>()
  do {
    const r = await call('search_expenditure_subjects', {
      document_kind: kind,
      fiscal_year: { min: year, max: year },
      where: { account_name: { eq: [ACCOUNT] }, is_leaf: { eq: true }, cofog_code: { is_null: false } },
      page_size: 1000,
      ...(token ? { page_token: token } : {}),
    } as WebOpInput<'search_expenditure_subjects'>)
    for (const s of r.subjects) {
      const cofog = cofogCodeOf(s)
      const code = codeOf.get(s.expenditure_id)
      if (!s.amount_yen || !cofog || !code) continue
      const id = (frameOf(cofog.split('.')[0]!) ?? OTHER_FRAME).id
      const f = fields.get(code) ?? {}
      f[id] = (f[id] ?? 0) + s.amount_yen
      fields.set(code, f)
    }
    token = r.next_page_token ?? undefined
  } while (token)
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
