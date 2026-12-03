// 集約の型（*/model.ts）の enum と、dbt の accepted_values（yml）が同じ値かを照合する（docs/prd/aggregate-api/dd.md）。
import { describe, expect, test } from 'bun:test'
import { DETAIL_TABLE, SUBJECT_TABLE } from './expenditure/repository'
import { PROJECT_COLUMNS, PROJECT_YEAR_COLUMNS, ProjectRow, ProjectYearRow } from './project/query'
import { REVENUE_DETAIL_TABLE, REVENUE_SUBJECT_TABLE } from './revenue/repository'
import { DIRECT_TABLES, TABLES, type ColumnSpec } from './shared/repository/columns'
import { MemberRow, PublicMeeting, PublicSpeech } from './assembly/repository'
import { DIRECTIONS, DirectionCode } from './evaluation/domain'
import { EvaluationOriginRow, EvaluationRow, IndicatorRow, IndicatorValueRow, SheetRow } from './evaluation/repository'
import { z } from 'zod'
import { DocumentKind } from './shared/domain'
import { Breakdown, LocationKind } from './expenditure/domain'
import { DetailRow, LocationRow, SubjectRow } from './expenditure/repository'
import { OriginRow } from './shared/repository/origin'
import { JurisdictionList } from './jurisdiction/usecase'
import { RevenueCategory } from './revenue/domain'
import { RevenueDetailRow, RevenueLocationRow, RevenueSubjectRow } from './revenue/repository'

/** 科目・内訳は表に無い列も検索の中で求めて返すので（ADR 0047）、検索の対象の列と照合する */
// 表に無い列を JOIN で引く検索・事業は、その列の一覧と照合する
const VIEWS: Record<string, readonly ColumnSpec[]> = {
  expenditure_subject: SUBJECT_TABLE.columns,
  expenditure_detail: DETAIL_TABLE.columns,
  revenue_subject: REVENUE_SUBJECT_TABLE.columns,
  revenue_detail: REVENUE_DETAIL_TABLE.columns,
  project: PROJECT_COLUMNS,
  project_year: PROJECT_YEAR_COLUMNS,
}
const columnsOfTable = (table: string) => VIEWS[table] ?? (TABLES[table] ?? DIRECT_TABLES[table])!.columns

const values = (table: string, column: string) => {
  const spec = columnsOfTable(table).find((c) => c.name === column)
  if (!spec?.values) throw new Error(`${table}.${column} に accepted_values が無い`)
  return [...spec.values].sort()
}
const sorted = (xs: readonly string[]) => [...xs].sort()
/** 表の列に JOIN で引く列を足した API の行の列 */
describe('型と表の値', () => {
  test.each([
    ['expenditure', 'document_kind', DocumentKind.options],
    ['expenditure_subject', 'document_kind', DocumentKind.options],
    ['expenditure_detail', 'document_kind', DocumentKind.options],
    ['expenditure_detail', 'breakdown', Breakdown.options],
    ['revenue_subject', 'document_kind', DocumentKind.options],
    ['revenue_subject', 'category', RevenueCategory.options],
    ['revenue_detail', 'document_kind', DocumentKind.options],
    ['expenditure_location', 'kind', LocationKind.options],
    ['evaluation_sheet', 'direction_code', DirectionCode.options],
    ['evaluation_sheet', 'direction_code', Object.keys(DIRECTIONS)],
  ] as const)('%s.%s', (table, column, options) => {
    expect(values(table, column)).toEqual(sorted(options))
  })
})

// API の行の schema（手で書いた zod）が、dbt の yml の列の集合・型・null の可否・accepted_values と合うか。
// 表の列を yml で変えたら、ここで schema の書き直しを求める。

type Shape = Record<string, z.ZodType>
const shapeOf = (schema: z.ZodType) => (schema as unknown as { shape: Shape }).shape

/** zod の列の schema を yml の型の語彙にする */
function describeColumn(schema: z.ZodType): { type: string; nullable: boolean; values?: (string | number)[] } {
  let s = schema as z.ZodType & { def: { type: string; innerType?: z.ZodType; entries?: Record<string, string> } }
  let nullable = false
  if (s.def.type === 'nullable') {
    nullable = true
    s = s.def.innerType as typeof s
  }
  const t = s.def.type
  if (t === 'enum') return { type: 'string', nullable, values: Object.values(s.def.entries!).sort() }
  if (t === 'number') return { type: (s as unknown as z.ZodNumber).format === 'safeint' ? 'integer' : 'number', nullable }
  return { type: t, nullable }
}

describe('API の行の schema と表の列', () => {
  const jurisdiction = shapeOf((shapeOf(JurisdictionList).jurisdictions as unknown as z.ZodArray).element as z.ZodType)
  test.each([
    ['expenditure_subject', shapeOf(SubjectRow), true],
    ['expenditure_detail', shapeOf(DetailRow), true],
    ['expenditure_location', shapeOf(LocationRow), true],
    ['revenue_subject', shapeOf(RevenueSubjectRow), true],
    ['revenue_detail', shapeOf(RevenueDetailRow), true],
    ['revenue_location', shapeOf(RevenueLocationRow), true],
    ['fiscal_origin', shapeOf(OriginRow), true],
    ['evaluation', shapeOf(EvaluationRow), true],
    ['evaluation_origin', shapeOf(EvaluationOriginRow), true],
    // シートは表の全列と、方向性の区分から組み立てた outlook
    ['evaluation_sheet', shapeOf(SheetRow), false],
    ['evaluation_indicator', shapeOf(IndicatorRow), true],
    ['evaluation_indicator_value', shapeOf(IndicatorValueRow), true],
    // 一覧の要約は自治体マスタの全列と、組み立てた列（収録範囲・年度）
    ['jurisdiction', jurisdiction, false],
    // 事業・事業の年度は表の列と、表に写さず JOIN で引く列
    ['project', shapeOf(ProjectRow), true],
    ['project_year', shapeOf(ProjectYearRow), true],
  ] as const)('%s', (table, shape, exact) => {
    const columns = columnsOfTable(table)
    if (exact) expect(Object.keys(shape).sort()).toEqual(columns.map((c) => c.name).sort())
    for (const c of columns) {
      const got = describeColumn(shape[c.name]!)
      expect({ column: c.name, ...got }).toEqual({
        column: c.name,
        type: c.type,
        nullable: c.nullable !== false,
        ...(c.values || got.values ? { values: [...(c.values ?? [])].sort() } : {}),
      })
    }
  })
})

// 会議録は表の列の一部を返す（取り直しの印・会議の ID・自治体コードは返さない列がある）。返す列は表と同じ型にする
describe('会議録の行の schema と表の列', () => {
  test.each([
    ['assembly_meeting', shapeOf(PublicMeeting)],
    ['assembly_speech', shapeOf(PublicSpeech)],
    ['assembly_member', shapeOf(MemberRow)],
  ] as const)('%s', (table, shape) => {
    const columns = columnsOfTable(table)
    for (const [name, schema] of Object.entries(shape)) {
      const c = columns.find((x) => x.name === name)
      expect(c, `${table}.${name}`).toBeDefined()
      const got = describeColumn(schema)
      expect({ column: name, ...got }).toEqual({
        column: name,
        type: c!.type,
        nullable: c!.nullable !== false,
        ...(c!.values || got.values ? { values: [...(c!.values ?? [])].sort() } : {}),
      })
    }
  })
})
