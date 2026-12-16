import type { RevenueDoc } from '../jurisdiction/types'
import type { Env } from './env'
import { apiCall } from './fudoki-api'
import { logError } from './log'

export async function loadRevenue(env: Env, code: string): Promise<RevenueDoc[]> {
  try {
    const { revenues } = await apiCall(env)('list_revenues', { jurisdiction_code: code, account_name: '一般会計', page_size: 1000 })
    return revenues.map((r) => {
      const at = r.kan.find((k) => k.page != null)
      const page = at?.page ?? null
      const origin = r.origins.find((o) => o.origin_id === at?.origin_id) ?? r.origins[0]
      return {
        year: r.fiscal_year,
        kind: r.document_kind,
        total: r.total_yen,
        kan: r.kan.map((k) => ({ name: k.name, yen: k.amount_yen, category: k.category, page: k.page })),
        origin: origin ? { title: origin.title, url: page && origin.origin_id === at?.origin_id ? `${origin.url}#page=${page}` : origin.url } : null,
      }
    })
  } catch (e) {
    logError(e)
    return []
  }
}
