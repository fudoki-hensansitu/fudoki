import { z } from 'zod'
import { FiscalYear, nameOf, nameOrNull, ResourceName, Yen } from '../shared/domain'

export const FirstYear = z
  .strictObject({
    kind: z.enum(['confirmed', 'before_coverage']).describe('confirmed 前の年度の資料があり、そこに無かった・before_coverage 前の年度の資料が無く、それより前は分からない'),
    fiscal_year: FiscalYear.describe('事業の行がある最初の年度'),
  })
  .meta({ id: 'ProjectFirstYear', description: '事業の最初の年度と、その確かさ。' })

export const LastYear = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('latest').describe('収録の最新の年度にある') }),
    z.strictObject({
      kind: z.enum(['confirmed', 'unknown']).describe('confirmed 次の年度の資料があり、そこに無かった・unknown 次の年度の資料がその会計に無い'),
      fiscal_year: FiscalYear.describe('事業の行がある最後の年度'),
    }),
  ])
  .meta({ id: 'ProjectLastYear', description: '事業の最後の年度と、その確かさ。latest なら続いている。' })

export const ProjectName = ResourceName('project', '事業の name。自治体は jurisdictions/ の後ろ。ID は一度振ったら変えない')
export const ProjectYearName = ResourceName('project_year', '事業の年度の name。事業は親の name、最後の段が年度（西暦）')

export const Project = z
  .strictObject({
    name: ProjectName,
    display_name: z.string().describe('最新の年度の事業の名前（当初予算の表記を優先。所管課の【】・[] を含む出典の表記のまま）'),
    account_name: z.string().describe('最新の年度の会計の名前'),
    parent_project: ResourceName('project', '親の事業の name').nullable().describe('予算書の入れ子の1つ上の事業。目の直下の事業は null。子の額は親の額に含まれる。'),
    first_year: FirstYear,
    last_year: LastYear,
  })
  .meta({ id: 'Project', description: '事業。予算書・決算書の事業の行を年度をまたいでつないだもの（つなぎ方は風土記の判断）。年度は list_project_years で引く。' })
export type Project = z.infer<typeof Project>

export const ProjectLine = z
  .strictObject({
    detail: ResourceName('expenditure_detail', '歳出の内訳の name'),
    subject: ResourceName('expenditure_subject', '内訳が載る科目（目。目の無い項の下は項）の name'),
    amount_yen: Yen.nullable().describe('内訳の額。印字が無ければ null。'),
  })
  .meta({ id: 'ProjectLine', description: 'その年度の資料の事業の行（歳出の内訳）。' })

const year = {
  name: ProjectYearName,
  display_name: z.string().describe('この年度の事業の名前（当初予算の表記を優先）'),
}

export const ProjectYear = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('both'), ...year, initial: ProjectLine, settlement: ProjectLine }),
    z.strictObject({ kind: z.literal('initial'), ...year, initial: ProjectLine }),
    z.strictObject({ kind: z.literal('settlement'), ...year, settlement: ProjectLine }),
  ])
  .meta({ id: 'ProjectYear', description: '事業の1年度。kind は当初予算・決算のどちらに行があるか（both 両方・initial 当初予算だけ・settlement 決算だけ）。年度と事業と自治体は name に、会計・款・項・目は行の subject の科目が持つ。' })
export type ProjectYear = z.infer<typeof ProjectYear>

export function toProject(r: Record<string, unknown>): Project {
  const j = String(r.jurisdiction_code)
  return {
    name: nameOf('project', j, String(r.project_id)),
    display_name: r.display_name,
    account_name: r.account_name,
    parent_project: nameOrNull('project', j, (r.parent_project_id as string | null) ?? null),
    first_year: { kind: r.first_year_kind, fiscal_year: r.first_year },
    last_year: r.last_year_kind === 'latest' ? { kind: 'latest' } : { kind: r.last_year_kind, fiscal_year: r.last_year },
  } as Project
}

export function toProjectYear(r: Record<string, unknown>): ProjectYear {
  const j = String(r.jurisdiction_code)
  const base = {
    name: nameOf('project_year', j, String(r.project_id), String(r.fiscal_year)),
    display_name: r.display_name,
  }
  const line = (e: unknown, d: unknown, k: unknown, amount_yen: unknown) =>
    d ? { detail: nameOf('expenditure_detail', j, String(e), String(d)), subject: nameOf('expenditure_subject', j, String(e), String(k)), amount_yen } : null
  const initial = line(r.initial_expenditure_id, r.initial_expenditure_detail_id, r.initial_expenditure_subject_id, r.budget_yen)
  const settlement = line(r.settlement_expenditure_id, r.settlement_expenditure_detail_id, r.settlement_expenditure_subject_id, r.settled_yen)
  if (initial && settlement) return { kind: 'both', ...base, initial, settlement } as ProjectYear
  if (initial) return { kind: 'initial', ...base, initial } as ProjectYear
  return { kind: 'settlement', ...base, settlement } as ProjectYear
}
