// まち比べ（/data/compare-map.json）の分野の額。api の歳出の集約（list_expenditures）から、資料ごとの一般会計の総額と分野の額を引く
import { frameOf, OTHER_FRAME } from '../jurisdiction/domains'
import type { DocumentKind } from './jurisdiction'
import type { Env } from './env'
import { apiCall, type WebOpOutput } from './fudoki-api'

/** 総額と、分野（DOMAIN_FRAMES の id。分類できないものは other）ごとの額 */
export type FieldTotals = { total: number; fields: Record<string, number> }

type Totals = WebOpOutput<'list_expenditures'>['expenditures'][number]
const DIVISIONS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] as const
const ACCOUNT = '一般会計'

/** 歳出の根の額を分野ごとの額にする。総額の無い（科目の表の無い）根は undefined */
function fieldTotalsOf(t: Totals): FieldTotals | undefined {
  if (t.total_yen == null || !(t.total_yen > 0)) return undefined
  const fields: Record<string, number> = {}
  const add = (id: string, yen: number | null) => yen && (fields[id] = (fields[id] ?? 0) + yen)
  for (const d of DIVISIONS) add((frameOf(d) ?? OTHER_FRAME).id, t[`cofog_${d}_yen`])
  add(OTHER_FRAME.id, t.cofog_unclassified_yen)
  return { total: t.total_yen, fields }
}

/** year 年度の決算（一般会計）の総額と分野の額を、自治体コードごとに（歳出の集約から絞って引く）。額の無い資料は入らない */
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
