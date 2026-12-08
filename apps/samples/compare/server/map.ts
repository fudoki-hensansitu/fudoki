import type { CompareMap } from '@fudoki/fiscal/compare'
import { fudokiFetch, type Env } from '../../server/fudoki'

export const EMPTY_MAP: CompareMap = { prefecture: '', cols: 0, rows: 0, year: null, towns: [], partial: false }

export async function loadCompareMap(env: Env, from: Headers): Promise<CompareMap> {
  const r = await fudokiFetch(env, from, '/data/compare-map.json')
  if (!r.ok) throw new Error(`風土記に繋がりませんでした（${r.status}）`)
  return (await r.json()) as CompareMap
}
