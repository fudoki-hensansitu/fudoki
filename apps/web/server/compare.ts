import { frameOf, OTHER_FRAME } from '../jurisdiction/domains'
import type { DocumentKind } from './jurisdiction'
import type { Env } from './env'
import { apiCall, type WebOpOutput } from './fudoki-api'

export type FieldTotals = { total: number; fields: Record<string, number> }

type Totals = WebOpOutput<'list_expenditures'>['expenditures'][number]
const DIVISIONS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] as const
const ACCOUNT = '一般会計'

function fieldTotalsOf(t: Totals): FieldTotals | undefined {
  if (t.total_yen == null || !(t.total_yen > 0)) return undefined
  const fields: Record<string, number> = {}
  const add = (id: string, yen: number | null) => yen && (fields[id] = (fields[id] ?? 0) + yen)
  for (const d of DIVISIONS) add((frameOf(d) ?? OTHER_FRAME).id, t[`cofog_${d}_yen`])
  add(OTHER_FRAME.id, t.cofog_unclassified_yen)
  return { total: t.total_yen, fields }
}

export async function loadFieldTotals(env: Env, year: number, kind: DocumentKind = 'settlement'): Promise<Map<string, FieldTotals>> {
  const out = new Map<string, FieldTotals>()
  let token: string | undefined
  do {
    const r = await apiCall(env)('list_expenditures', { fiscal_year: year, document_kind: kind, account_name: ACCOUNT, page_size: 1000, ...(token ? { page_token: token } : {}) })
    for (const e of r.expenditures) {
      const t = fieldTotalsOf(e)
      if (t) out.set(e.jurisdiction_code, t)
    }
    token = r.next_page_token ?? undefined
  } while (token)
  return out
}
