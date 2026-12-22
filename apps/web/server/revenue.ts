import type { RevenueDoc } from '../jurisdiction/types'
import type { Env } from './env'
import { apiCall, pageOf } from './fudoki-api'
import { logError } from './log'

export async function loadRevenueDocs(env: Env, code: string): Promise<RevenueDoc[]> {
  try {
    const call = apiCall(env)
    const { revenues } = await call('list_revenues', { parent: `jurisdictions/${code}`, account_name: '一般会計', page_size: 1000 })
    return await Promise.all(
      revenues.map(async (r) => {
        const { subjects: kan } = await call('list_revenue_subjects', { parent: r.name, level: 'kan', page_size: 1000 })
        const at = kan.find((k) => pageOf(k.location) != null)
        const page = at ? pageOf(at.location) : null
        const origin = r.origins.find((o) => o.origin_id === at?.origin_id) ?? r.origins[0]
        return {
          year: r.fiscal_year,
          kind: r.document_kind,
          total: r.total_yen,
          kan: kan.map((k) => ({ name: k.display_name, yen: k.amount_yen, category: k.category, page: pageOf(k.location) })),
          origin: origin ? { title: origin.title, url: page && origin.origin_id === at?.origin_id ? `${origin.url}#page=${page}` : origin.url } : null,
        }
      }),
    )
  } catch (e) {
    logError(e)
    return []
  }
}
