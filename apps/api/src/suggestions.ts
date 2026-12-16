import { validSuggestions, type Suggestion } from '../../../packages/fiscal/suggestions'
import { subjectScopes, type SubjectScope } from './expenditure/query'
import type { Ctx } from './shared/usecase'

interface Node {
  subject_id: string
  name: string
  amount_yen: number | null
  is_leaf: boolean
}

const KIND_LABEL: Record<string, string> = { settlement: '決算', initial: '当初予算' }
const LABEL_NAME_CHARS = 14

const short = (name: string) => (name.length > LABEL_NAME_CHARS ? `${name.slice(0, LABEL_NAME_CHARS)}…` : name)
const biggest = (nodes: Node[]) => nodes.reduce<Node | undefined>((top, n) => (n.amount_yen !== null && n.amount_yen > (top?.amount_yen ?? -1) ? n : top), undefined)

const SUGGESTING = new Set(['list_expenditure_subjects', 'list_expenditure_details', 'search_expenditure_subjects', 'search_expenditure_details'])

const nodesOf = (tool: string, out: unknown): Node[] => {
  if (!SUGGESTING.has(tool)) return []
  const rows = out as { subjects?: Node[]; details?: Node[] }
  return rows.subjects ?? rows.details ?? []
}

export function suggestionsFor(tool: string, out: unknown, scopes: Record<string, SubjectScope>): Suggestion[] {
  const nodes = nodesOf(tool, out)
  const focus = biggest(nodes)
  const drill = biggest(nodes.filter((n) => !n.is_leaf))
  if (!focus) return []

  const scope = (n: Node) => {
    const s = scopes[n.subject_id]
    if (!s) return '同じ自治体'
    return `${s.jurisdiction_name ?? '同じ自治体'}の${s.fiscal_year}年度${KIND_LABEL[s.document_kind] ?? s.document_kind}（${s.account_name}）`
  }
  const out3: Suggestion[] = []
  if (drill) out3.push({ label: `「${short(drill.name)}」の内訳を見る`, prompt: `${scope(drill)}の「${drill.name}」の内訳を見せて` })
  out3.push({ label: `「${short(focus.name)}」を他の年度と比べる`, prompt: `${scope(focus)}の「${focus.name}」を他の年度と比べて` })
  out3.push({ label: `「${short(focus.name)}」を他の自治体と比べる`, prompt: `${scope(focus)}の「${focus.name}」を他の自治体と比べて` })
  return validSuggestions(out3)
}

export function scopesFor(ctx: Ctx, tool: string, out: unknown): Promise<Record<string, SubjectScope>> {
  const nodes = nodesOf(tool, out)
  const focus = biggest(nodes)
  const drill = biggest(nodes.filter((n) => !n.is_leaf))
  return subjectScopes(ctx, [focus, drill].flatMap((n) => (n ? [n.subject_id] : [])))
}

export const jurisdictionNamesOf = (scopes: Record<string, SubjectScope>): Record<string, string> =>
  Object.fromEntries(Object.values(scopes).flatMap((s) => (s.jurisdiction_name ? [[s.jurisdiction_code, s.jurisdiction_name]] : [])))
