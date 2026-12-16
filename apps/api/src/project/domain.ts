import { z } from 'zod'
import { FiscalYear, Id, JurisdictionCode, Printed, PrintedOrNull, Yen } from '../shared/domain'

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

export const Project = z
  .strictObject({
    project_id: Id('事業の ID。一度振ったら変えない'),
    jurisdiction_code: JurisdictionCode,
    name: z.string().describe('最新の年度の事業の名前（当初予算の表記を優先。所管課の【】・[] を含む出典の表記のまま）'),
    account_name: z.string().describe('最新の年度の会計の名前'),
    parent_project_id: Id('親の事業の ID').nullable().describe('予算書の入れ子の1つ上の事業。目の直下の事業は null。子の額は親の額に含まれる。'),
    first_year: FirstYear,
    last_year: LastYear,
  })
  .meta({ id: 'Project', description: '事業。予算書・決算書の事業の行を年度をまたいでつないだもの（つなぎ方は風土記の判断）。年度は list_project_years で引く。' })
export type Project = z.infer<typeof Project>

export const ProjectLine = z
  .strictObject({
    detail_id: Id('歳出の内訳の ID'),
    subject_id: Id('内訳が載る科目（目。目の無い項の下は項）の ID'),
    amount_yen: Yen.nullable().describe('内訳の額。印字が無ければ null。'),
  })
  .meta({ id: 'ProjectLine', description: 'その年度の資料の事業の行（歳出の内訳）。' })

const year = {
  project_year_id: Id('事業の年度の ID'),
  project_id: Id('事業の ID'),
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear,
  name: z.string().describe('この年度の事業の名前（当初予算の表記を優先）'),
  account_name: z.string().describe('この年度の会計の名前'),
  kan: Printed.describe('事業の行が載る款。当初予算の行を優先。'),
  kou: PrintedOrNull.describe('項。款の直下の目の下の事業は null。'),
  moku: PrintedOrNull.describe('目。目の無い項の下の事業は null。'),
}

export const ProjectYear = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('both'), ...year, initial: ProjectLine, settlement: ProjectLine }),
    z.strictObject({ kind: z.literal('initial'), ...year, initial: ProjectLine }),
    z.strictObject({ kind: z.literal('settlement'), ...year, settlement: ProjectLine }),
  ])
  .meta({ id: 'ProjectYear', description: '事業の1年度。kind は当初予算・決算のどちらに行があるか（both 両方・initial 当初予算だけ・settlement 決算だけ）。' })
export type ProjectYear = z.infer<typeof ProjectYear>

export function toProject(r: Record<string, unknown>): Project {
  return {
    project_id: r.project_id,
    jurisdiction_code: r.jurisdiction_code,
    name: r.name,
    account_name: r.account_name,
    parent_project_id: r.parent_project_id,
    first_year: { kind: r.first_year_kind, fiscal_year: r.first_year },
    last_year: r.last_year_kind === 'latest' ? { kind: 'latest' } : { kind: r.last_year_kind, fiscal_year: r.last_year },
  } as Project
}

const printed = (code: unknown, name: unknown) => (name === null || name === undefined ? null : { code: (code ?? null) as string | null, name: name as string })

export function toProjectYear(r: Record<string, unknown>): ProjectYear {
  const base = {
    project_year_id: r.project_year_id,
    project_id: r.project_id,
    jurisdiction_code: r.jurisdiction_code,
    fiscal_year: r.fiscal_year,
    name: r.name,
    account_name: r.account_name,
    kan: printed(r.kan_code, r.kan_name),
    kou: printed(r.kou_code, r.kou_name),
    moku: printed(r.moku_code, r.moku_name),
  }
  const initial = r.initial_expenditure_detail_id ? { detail_id: r.initial_expenditure_detail_id, subject_id: r.initial_expenditure_subject_id, amount_yen: r.budget_yen } : null
  const settlement = r.settlement_expenditure_detail_id ? { detail_id: r.settlement_expenditure_detail_id, subject_id: r.settlement_expenditure_subject_id, amount_yen: r.settled_yen } : null
  if (initial && settlement) return { kind: 'both', ...base, initial, settlement } as ProjectYear
  if (initial) return { kind: 'initial', ...base, initial } as ProjectYear
  return { kind: 'settlement', ...base, settlement } as ProjectYear
}
