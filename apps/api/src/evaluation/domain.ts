import { z } from 'zod'
import { DirectionCode, FiscalYear, Id, Grade, JurisdictionCode, PrintedOrNull, Yen } from '../shared/domain'

export { DirectionCode, Grade } from '../shared/domain'

export const DIRECTION_GRADES: Record<z.infer<typeof DirectionCode>, z.infer<typeof Grade>> = {
  new: 'A',
  expand: 'A',
  keep: 'B',
  statutory: 'B',
  as_planned: 'B',
  improve: 'C',
  resize: 'C',
  reduce: 'C',
  merge: 'D',
  complete: 'D',
  end: 'D',
  consider_end: 'D',
}

export const Outlook = z
  .strictObject({
    code: DirectionCode.describe('今後の方向性の区分（direction_code）'),
    grade: Grade.describe('区分を4つにまとめたもの（A 広げる・B 続ける・C 見直す・D 終える）'),
  })
  .nullable()
  .describe('今後の方向性の区分と、それを4つにまとめた区分（風土記の判断）。区分が当たらないシートは空')

export function outlookOf(code: string | null): z.infer<typeof Outlook> {
  const grade = code ? DIRECTION_GRADES[code as z.infer<typeof DirectionCode>] : undefined
  return grade ? { code: code as z.infer<typeof DirectionCode>, grade } : null
}

export const EvaluationOrigin = z
  .strictObject({
    origin_id: z.string(),
    title: z.string().nullable().describe('冊の名前。印字が無ければ null。'),
    url: z.url().describe('公式サイトの公開 URL（ファイルそのもの）'),
    landing_url: z.url().nullable().describe('ファイルを載せた頁の URL'),
    sha256: z.string().regex(/^[0-9a-f]{64}$/).describe('風土記が保存したファイルの SHA-256'),
  })
  .meta({ id: 'EvaluationOrigin', description: '事業評価の出典（評価シートの冊）。' })

export const Evaluation = z
  .strictObject({
    evaluation_id: Id('事業評価の ID'),
    jurisdiction_code: JurisdictionCode,
    fiscal_year: FiscalYear.describe('評価した事業を行った年度'),
    origins: z.array(EvaluationOrigin).describe('この年度の評価シートの冊'),
  })
  .meta({ id: 'Evaluation', description: '事業評価。自治体 × 評価した事業を行った年度ごとの1つ。シートは list_evaluation_sheets で引く。' })
export type Evaluation = z.infer<typeof Evaluation>

export const IndicatorValue = z
  .strictObject({
    fiscal_year: FiscalYear,
    target: z.string().nullable().describe('目標（シートの表記のまま）'),
    actual: z.string().nullable().describe('実績（シートの表記のまま）'),
  })
  .meta({ id: 'IndicatorValue', description: '指標の1年度の目標と実績。' })

export const Indicator = z
  .strictObject({
    indicator_id: Id('指標の ID'),
    name: z.string().nullable(),
    unit: z.string().nullable(),
    definition: z.string().nullable(),
    final_target: z.string().nullable().describe('最終目標（シートの表記のまま）'),
    final_target_year: z.string().nullable().describe('最終目標の年度（シートの表記のまま）'),
    values: z.array(IndicatorValue).describe('年度の順'),
  })
  .meta({ id: 'Indicator', description: '評価シートの指標（シートの表記のまま。数ではない）。' })

export const EvaluationSheet = z
  .strictObject({
    sheet_id: Id('評価シートの ID'),
    evaluation_id: Id('事業評価の ID'),
    jurisdiction_code: JurisdictionCode,
    fiscal_year: FiscalYear,
    name: z.string().describe('事業の名前（シートの印字）'),
    bureau: z.string().nullable().describe('シートに印字された所管の部'),
    department: z.string().nullable().describe('シートに印字された所管の課'),
    budget_subject: z
      .strictObject({ account_name: z.string().nullable(), kan: PrintedOrNull, kou: PrintedOrNull, moku: PrintedOrNull, project_name: z.string().nullable().describe('予算科目の事業の印字') })
      .describe('シートに印字された予算科目。印字が無い段は null。'),
    budget_yen: Yen.nullable().describe('シートに印字された予算額。歳出の額と足さない。'),
    settled_yen: Yen.nullable().describe('シートに印字された決算額。歳出の額と足さない。'),
    printed_grade: z.string().nullable().describe('シートに印字された評価の区分（自治体ごとの表記のまま）'),
    direction: z.string().nullable().describe('シートに印字された今後の方向性'),
    outlook: Outlook,
    initial_expenditure_subject_id: Id('当初予算の目').nullable().describe('印字の予算科目に当たった当初予算の目（風土記の判断）。当たらなければ null。'),
    settlement_expenditure_subject_id: Id('決算の目').nullable().describe('印字の予算科目に当たった決算の目（風土記の判断）。当たらなければ null。'),
    project_ids: z.array(z.string()).describe('結び付いた事業（get_project の project_id。風土記の判断）。無ければ空。'),
    indicators: z.array(Indicator).describe('シートの指標（印字の順）'),
    origin_id: z.string().describe('印字された冊（Evaluation.origins の origin_id）'),
    page: z.int().min(1).describe('冊の中の1始まりの頁'),
  })
  .meta({ id: 'EvaluationSheet', description: '評価シート。1枚が事業（品川は小事業）の1年度。' })
export type EvaluationSheet = z.infer<typeof EvaluationSheet>

const printed = (code: unknown, name: unknown) => (name === null ? null : { code: (code ?? null) as string | null, name: name as string })

export function toSheet(r: Record<string, unknown>, projects: string[], indicators: z.infer<typeof Indicator>[]): EvaluationSheet {
  return {
    sheet_id: r.sheet_id,
    evaluation_id: r.evaluation_id,
    jurisdiction_code: r.jurisdiction_code,
    fiscal_year: r.fiscal_year,
    name: r.name,
    bureau: r.department,
    department: r.division,
    budget_subject: {
      account_name: r.account_name,
      kan: printed(r.kan_code, r.kan_name),
      kou: printed(r.kou_code, r.kou_name),
      moku: printed(r.moku_code, r.moku_name),
      project_name: r.jigyo_name,
    },
    budget_yen: r.budget_yen,
    settled_yen: r.settled_yen,
    printed_grade: r.grade_label,
    direction: r.direction,
    outlook: outlookOf((r.direction_code as string | null) ?? null),
    initial_expenditure_subject_id: r.initial_expenditure_subject_id,
    settlement_expenditure_subject_id: r.settlement_expenditure_subject_id,
    project_ids: projects,
    indicators,
    origin_id: r.origin_id,
    page: r.page,
  } as EvaluationSheet
}
