// 事業評価の集約: 自治体の1年度（評価した事業を行った年度）分の事務事業評価。評価シート全部を持つ。
import { z } from 'zod'
import { FiscalYear, JurisdictionCode, PagedOrigin, Yen } from '../shared/domain'

export const Grade = z.enum(['A', 'B', 'C', 'D'])
/** 今後の方向性の共通の区分（風土記の判断）。印字は direction */
export const DirectionCode = z.enum(['new', 'expand', 'keep', 'statutory', 'as_planned', 'improve', 'resize', 'reduce', 'merge', 'complete', 'end', 'consider_end'])

/** 方向性の区分ごとの言い方と、まとめた4区分（風土記の判断）。品川の評価の区分（A〜D）とも一致する */
export const DIRECTIONS: Record<z.infer<typeof DirectionCode>, { label: string; grade: z.infer<typeof Grade> }> = {
  new: { label: '新しい取り組みを始める', grade: 'A' },
  expand: { label: '拡大・拡充する', grade: 'A' },
  keep: { label: '今のまま続ける', grade: 'B' },
  statutory: { label: '法令で決まっている', grade: 'B' },
  as_planned: { label: '計画どおり続ける', grade: 'B' },
  improve: { label: 'やり方を見直す', grade: 'C' },
  resize: { label: '対象・規模を見直す', grade: 'C' },
  reduce: { label: '縮小・一部をやめる', grade: 'C' },
  merge: { label: 'ほかの事業へ統合', grade: 'D' },
  complete: { label: '完了した', grade: 'D' },
  end: { label: 'やめた', grade: 'D' },
  consider_end: { label: 'やめるか検討中', grade: 'D' },
}
export const GRADE_LABELS: Record<z.infer<typeof Grade>, string> = { A: '広げる', B: '続ける', C: '見直す', D: '終える' }

/** 今後の方向性。印字（direction・grade_label）を自治体をまたいで比べられるようにまとめたもの */
export const Outlook = z
  .strictObject({
    code: DirectionCode.describe('今後の方向性の区分（direction_code）'),
    label: z.string().describe('区分の言い方'),
    grade: Grade.describe('区分を4つにまとめたもの（A 広げる・B 続ける・C 見直す・D 終える）'),
    grade_label: z.string().describe('4区分の言い方'),
  })
  .nullable()
  .describe('今後の方向性の区分と、それを4つにまとめた区分（風土記の判断）。区分が当たらないシートは空')

export function outlookOf(code: string | null): z.infer<typeof Outlook> {
  const d = code ? DIRECTIONS[code as z.infer<typeof DirectionCode>] : undefined
  return d ? { code: code as z.infer<typeof DirectionCode>, label: d.label, grade: d.grade, grade_label: GRADE_LABELS[d.grade] } : null
}

export const IndicatorYear = z.strictObject({
  fiscal_year: FiscalYear,
  target: z.string().nullable().describe('シートの表記のまま'),
  actual: z.string().nullable().describe('シートの表記のまま'),
})

export const Indicator = z.strictObject({
  indicator_id: z.string(),
  name: z.string(),
  unit: z.string().nullable(),
  definition: z.string().nullable(),
  final_target: z.string().nullable().describe('シートの表記のまま'),
  final_target_year: z.string().nullable().describe('シートの表記のまま（例: 令和8年度）'),
  years: z.array(IndicatorYear),
})

/** シートに印字された予算科目。事業に紐付けた根拠。読めない欄は空 */
export const BudgetSubject = z.strictObject({
  account: z.string().nullable(),
  kan: z.string().nullable(),
  kou: z.string().nullable(),
  moku: z.string().nullable(),
  jigyo: z.string().nullable(),
})

/** 評価シート。1枚 = 事業（品川は小事業）の1年度。出典と頁で1枚が決まる */
export const EvaluationSheet = z.strictObject({
  sheet_id: z.string(),
  name: z.string().describe('事業（品川は小事業）の名前。資料のまま'),
  budget_subject: BudgetSubject,
  department: z.string().nullable(),
  division: z.string().nullable(),
  budget_yen: Yen.nullable().describe('シートの事業の額。歳出の行とは足さない'),
  settled_yen: Yen.nullable(),
  grade_label: z.string().nullable().describe('シートの表記。読めない欄は空'),
  direction: z.string().nullable().describe('今後の方向。シートの表記。読めない欄は空'),
  outlook: Outlook,
  project_ids: z.array(z.string()).describe('つないだ事業（事業の集約の ID。風土記の判断）。所管課ごとの複数の事業につながることがある'),
  indicators: z.array(Indicator),
  origin: PagedOrigin,
})
export type EvaluationSheet = z.infer<typeof EvaluationSheet>

/** 事業評価の根 */
export const Evaluation = z.strictObject({
  evaluation_id: z.string(),
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear.describe('評価した事業を行った年度'),
  sheets: z.array(EvaluationSheet),
})
export type Evaluation = z.infer<typeof Evaluation>

