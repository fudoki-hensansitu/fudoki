import { parentOf } from '../../../packages/fiscal/names'
import { validSuggestions, type Suggestion } from '../../../packages/fiscal/suggestions'
import type { ApiCall, WebOpOutput } from './fudoki-api'
import { fetchExpenditures } from './subject-path'

type Row = WebOpOutput<'search_expenditure_subjects'>['subjects'][number] | WebOpOutput<'search_expenditure_details'>['details'][number]

const KIND_LABEL: Record<string, string> = { settlement: '決算', initial: '当初予算' }
const LABEL_NAME_CHARS = 14

const SUGGESTING = new Set(['list_expenditure_subjects', 'list_expenditure_details', 'search_expenditure_subjects', 'search_expenditure_details'])

const short = (name: string) => (name.length > LABEL_NAME_CHARS ? `${name.slice(0, LABEL_NAME_CHARS)}…` : name)
const biggest = (rows: Row[]) => rows.reduce<Row | undefined>((top, r) => (r.amount_yen !== null && r.amount_yen > (top?.amount_yen ?? -1) ? r : top), undefined)

const rowsOf = (tool: string, out: unknown): Row[] => {
  if (!SUGGESTING.has(tool)) return []
  const { subjects, details } = out as { subjects?: Row[]; details?: Row[] }
  return subjects ?? details ?? []
}

export async function suggestionsFor(call: ApiCall, tool: string, out: unknown): Promise<Suggestion[]> {
  const rows = rowsOf(tool, out)
  const focus = biggest(rows)
  if (!focus) return []
  const drill = biggest(rows.filter((r) => !r.is_leaf))

  const expenditures = [...new Set([focus, ...(drill ? [drill] : [])].map((r) => parentOf(r.name)))]
  const jurisdictions = [...new Set(expenditures.map((name) => parentOf(name)))]
  const [found, places] = await Promise.all([
    fetchExpenditures(call, expenditures),
    Promise.all(jurisdictions.map((name) => call('get_jurisdiction', { name }).catch(() => null))),
  ])
  const placeOf = new Map(places.flatMap((j) => (j ? [[j.name, j.display_name] as const] : [])))
  const scope = (r: Row) => {
    const e = found.get(parentOf(r.name))
    if (!e) return '同じ自治体'
    return `${placeOf.get(parentOf(e.name)) ?? '同じ自治体'}の${e.fiscal_year}年度${KIND_LABEL[e.document_kind] ?? e.document_kind}（${e.account_name}）`
  }
  return validSuggestions([
    ...(drill ? [{ label: `「${short(drill.display_name)}」の内訳を見る`, prompt: `${scope(drill)}の「${drill.display_name}」の内訳を見せて` }] : []),
    { label: `「${short(focus.display_name)}」を他の年度と比べる`, prompt: `${scope(focus)}の「${focus.display_name}」を他の年度と比べて` },
    { label: `「${short(focus.display_name)}」を他の自治体と比べる`, prompt: `${scope(focus)}の「${focus.display_name}」を他の自治体と比べて` },
  ])
}
