import { z } from 'zod'
import { FiscalYear, JurisdictionCode } from '../shared/domain'

export const ProjectStart = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('confirmed'), fiscal_year: FiscalYear.describe('前の年度の資料があり、そこに無かった') }),
  z.strictObject({ kind: z.literal('before_coverage'), first_seen: FiscalYear.describe('前の年度の資料が無く、それより前は分からない') }),
])

export const ProjectEnd = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('confirmed'), last_year: FiscalYear.describe('次の年度の資料があり、そこに無かった') }),
  z.strictObject({ kind: z.literal('latest') }),
  z.strictObject({ kind: z.literal('unknown'), last_seen: FiscalYear.describe('次の年度の資料（その会計）が収録に無い') }),
])

export const LineRef = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('detail'), expenditure_detail_id: z.string() }),
  z.strictObject({ kind: z.literal('moku'), expenditure_subject_id: z.string() }),
])

const yearCommon = { project_year_id: z.string(), fiscal_year: FiscalYear }

export const ProjectYear = z.discriminatedUnion('kind', [
  z.strictObject({ ...yearCommon, kind: z.literal('both'), initial: LineRef, settlement: LineRef }),
  z.strictObject({ ...yearCommon, kind: z.literal('initial'), initial: LineRef }),
  z.strictObject({ ...yearCommon, kind: z.literal('settlement'), settlement: LineRef }),
])

export const Project = z.strictObject({
  project_id: z.string().describe('代理キー。一度振ったら変えない'),
  jurisdiction_code: JurisdictionCode,
  name: z.string().describe('最新の年度の表記'),
  start: ProjectStart,
  end: ProjectEnd,
  parent_project_id: z.string().nullable().describe('予算書の入れ子の1つ上の事業。目の直下の事業は持たない'),
  years: z.array(ProjectYear).min(1),
})
export type Project = z.infer<typeof Project>
