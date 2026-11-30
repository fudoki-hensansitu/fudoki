// 事業評価の集約の問い合わせ。根・シート・出典は1つの batch（トランザクション）で読み、同期の入れ替えをまたいで食い違わないようにする。
import { z } from 'zod'
import { ApiError, DEFAULT_PAGE_SIZE } from '../shared/domain'
import {
  described,
  EVALUATION_INDICATOR_TABLE,
  EVALUATION_INDICATOR_VALUE_TABLE,
  EVALUATION_ORIGIN_TABLE,
  EVALUATION_SHEET_PROJECT_TABLE,
  EVALUATION_SHEET_SEARCH,
  EVALUATION_SHEET_TABLE,
  EVALUATION_TABLE,
  columnsOf,
  selectListOf,
  toRow,
} from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { buildWhere, searchRows, withExtra, type Condition, type SearchQuery } from '../shared/repository/search'
import { DirectionCode, Outlook, outlookOf } from './domain'

// 表の行。列は表（columns.json）のまま。列の集合・型・null の可否・accepted_values は model.test.ts が照合する。

export const EvaluationRow = z
  .strictObject(
    described('evaluation', {
      evaluation_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
    })
  )
  .meta({ id: 'EvaluationRow', description: '事業評価の根（自治体 × 評価した事業を行った年度）。' })

export const EvaluationOriginRow = z
  .strictObject(
    described('evaluation_origin', {
      origin_id: z.string(),
      evaluation_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      title: z.string().nullable(),
      url: z.string(),
      landing_url: z.string().nullable(),
      sha256: z.string(),
    })
  )
  .meta({ id: 'EvaluationOriginRow', description: '事業評価の出典（評価シートの冊）。' })

export const SheetRow = z
  .strictObject({
    ...described('evaluation_sheet', {
      sheet_id: z.string(),
      evaluation_id: z.string(),
      origin_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      page: z.int(),
      name: z.string(),
      account_name: z.string().nullable(),
      kan_name: z.string().nullable(),
      kou_name: z.string().nullable(),
      moku_name: z.string().nullable(),
      jigyo_name: z.string().nullable(),
      kan_code: z.string().nullable(),
      kou_code: z.string().nullable(),
      moku_code: z.string().nullable(),
      department: z.string().nullable(),
      division: z.string().nullable(),
      budget_yen: z.int().nullable(),
      settled_yen: z.int().nullable(),
      grade_label: z.string().nullable(),
      direction: z.string().nullable(),
      direction_code: DirectionCode.nullable(),
      initial_expenditure_subject_id: z.string().nullable(),
      settlement_expenditure_subject_id: z.string().nullable(),
    }),
    // 表の列ではなく、direction_code から組み立てる
    outlook: Outlook,
    // 表の列ではなく、evaluation_sheet_project から引く
    project_ids: z
      .array(z.string())
      .describe('Projects this sheet is linked to (project_id of get_project; Fudoki\'s judgment). One sheet can link to several projects (one per department line), and several sheets to one project. Empty when not linked.'),
  })
  .meta({ id: 'EvaluationSheetRow', description: '評価シート（1枚 = 事業（品川は小事業）の1年度）。' })

export const IndicatorRow = z
  .strictObject(
    described('evaluation_indicator', {
      indicator_id: z.string(),
      sheet_id: z.string(),
      position: z.int(),
      name: z.string().nullable(),
      unit: z.string().nullable(),
      definition: z.string().nullable(),
      final_target_text: z.string().nullable(),
      final_target_year_text: z.string().nullable(),
    })
  )
  .meta({ id: 'EvaluationIndicatorRow', description: '評価シートの指標。' })

export const IndicatorValueRow = z
  .strictObject(
    described('evaluation_indicator_value', {
      value_id: z.string(),
      indicator_id: z.string(),
      fiscal_year: z.int(),
      target_text: z.string().nullable(),
      actual_text: z.string().nullable(),
    })
  )
  .meta({ id: 'EvaluationIndicatorValueRow', description: '指標の年度ごとの目標と実績（シートの表記のまま）。' })

export type EvaluationRow = z.infer<typeof EvaluationRow>
export type EvaluationOriginRow = z.infer<typeof EvaluationOriginRow>
export type SheetRow = z.infer<typeof SheetRow>
export type IndicatorRow = z.infer<typeof IndicatorRow>
export type IndicatorValueRow = z.infer<typeof IndicatorValueRow>

type EvaluationResult = { evaluation: EvaluationRow; sheets: SheetRow[]; next_page_token: string | null; origins: EvaluationOriginRow[] }
type SheetResult = { sheet: SheetRow; indicators: IndicatorRow[]; indicator_values: IndicatorValueRow[]; origins: EvaluationOriginRow[] }
type SheetSearchResult = { sheets: SheetRow[]; next_page_token: string | null; origins: EvaluationOriginRow[] }
type SheetCountResult = { counts: { outlook: z.infer<typeof Outlook>; size: number }[] }

const ORIGIN = { table: EVALUATION_ORIGIN_TABLE, selectList: selectListOf(EVALUATION_ORIGIN_TABLE) }
const S = EVALUATION_SHEET_TABLE
const rows = (table: string, results: Record<string, unknown>[]) => results.map((r) => toRow(columnsOf(table), r))
const L = EVALUATION_SHEET_PROJECT_TABLE
/** シートの行に、方向性の区分から組み立てた outlook と、つないだ事業を足す */
const withDerived =
  (projects: Map<string, string[]>) =>
  <T extends Record<string, unknown>>(row: T) => ({
    ...row,
    outlook: outlookOf((row.direction_code as string | null) ?? null),
    project_ids: projects.get(row.sheet_id as string) ?? [],
  })

/** シートの ID の並び（JSON 1つを bind する。bind の数の上限に掛からない）からつないだ事業を引く文 */
const LINKS_OF_SHEETS = `SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" IN (SELECT value FROM json_each(?)) ORDER BY "sheet_id", "project_id"`
const projectsOf = (results: Record<string, unknown>[]) => {
  const out = new Map<string, string[]>()
  for (const r of results) out.set(r.sheet_id as string, [...(out.get(r.sheet_id as string) ?? []), r.project_id as string])
  return out
}
const readProjects = async (ctx: Ctx, sheetIds: string[]) =>
  sheetIds.length ? projectsOf((await ctx.db.prepare(LINKS_OF_SHEETS).bind(JSON.stringify(sheetIds)).all()).results) : new Map<string, string[]>()

/** project_ids の入力を、つないだ事業で絞る条件にする */
const byProjects = (projectIds: string[] | undefined): Condition | undefined =>
  projectIds ? { sql: `"sheet_id" IN (SELECT "sheet_id" FROM ${L} WHERE "project_id" IN (SELECT value FROM json_each(?)))`, params: [JSON.stringify(projectIds)] } : undefined

/** 自治体の事業評価の年度（自治体コード・年度の順） */
export async function listEvaluations(ctx: Ctx, input: { jurisdiction_code?: string; page_size: number; page_token?: string }): Promise<{ evaluations: EvaluationRow[]; next_page_token: string | null }> {
  const code = input.jurisdiction_code
  const fp = ['evaluations', code ?? null]
  const offset = await decodeToken(input.page_token, fp)
  const where = code === undefined ? '' : 'WHERE "jurisdiction_code" = ? '
  const { results } = await ctx.db
    .prepare(`SELECT ${selectListOf(EVALUATION_TABLE)} FROM ${EVALUATION_TABLE} ${where}ORDER BY "jurisdiction_code", "fiscal_year", "evaluation_id" LIMIT ? OFFSET ?`)
    .bind(...(code === undefined ? [] : [code]), input.page_size + 1, offset)
    .all()
  return {
    evaluations: rows(EVALUATION_TABLE, results.slice(0, input.page_size)) as EvaluationRow[],
    next_page_token: results.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export interface EvaluationInput {
  evaluation_id: string
  page_size?: number
  page_token?: string
}

/** 事業評価の根と、その年度の出典・評価シート（ページ） */
export async function getEvaluation(ctx: Ctx, input: EvaluationInput): Promise<EvaluationResult> {
  const { db } = ctx
  const id = input.evaluation_id
  const limit = input.page_size ?? DEFAULT_PAGE_SIZE
  const fp = ['get_evaluation', id]
  const offset = await decodeToken(input.page_token, fp)
  const page = `SELECT "sheet_id" FROM ${S.table} WHERE "evaluation_id" = ? ORDER BY "origin_id", "page", "sheet_id" LIMIT ? OFFSET ?`
  const [root, sheets, origins, links] = await db.batch([
    db.prepare(`SELECT ${selectListOf(EVALUATION_TABLE)} FROM ${EVALUATION_TABLE} WHERE "evaluation_id" = ?`).bind(id),
    db.prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "evaluation_id" = ? ORDER BY "origin_id", "page", "sheet_id" LIMIT ? OFFSET ?`).bind(id, limit + 1, offset),
    db.prepare(`SELECT ${ORIGIN.selectList} FROM ${ORIGIN.table} WHERE "evaluation_id" = ? ORDER BY "origin_id"`).bind(id),
    db.prepare(`SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" IN (${page}) ORDER BY "sheet_id", "project_id"`).bind(id, limit, offset),
  ])
  const r = root!.results[0]
  if (!r) throw new ApiError(404, 'NOT_FOUND', `事業評価が見つかりません: ${id}`)
  const more = sheets!.results.length > limit
  return {
    evaluation: toRow(columnsOf(EVALUATION_TABLE), r),
    sheets: rows(S.table, sheets!.results.slice(0, limit)).map(withDerived(projectsOf(links!.results))),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
    origins: rows(ORIGIN.table, origins!.results),
  } as unknown as EvaluationResult
}

/** 評価シート1枚と、その指標・年度ごとの値・出典 */
export async function getSheet(ctx: Ctx, input: { sheet_id: string }): Promise<SheetResult> {
  const { db } = ctx
  const id = input.sheet_id
  const I = EVALUATION_INDICATOR_TABLE
  const V = EVALUATION_INDICATOR_VALUE_TABLE
  const valueList = columnsOf(V).map((c) => `v."${c.name}"`).join(', ')
  const [sheet, indicators, values, origins, links] = await db.batch([
    db.prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "sheet_id" = ?`).bind(id),
    db.prepare(`SELECT ${selectListOf(I)} FROM ${I} WHERE "sheet_id" = ? ORDER BY "position", "indicator_id"`).bind(id),
    db
      .prepare(`SELECT ${valueList} FROM ${V} v JOIN ${I} i ON i."indicator_id" = v."indicator_id" WHERE i."sheet_id" = ? ORDER BY i."position", v."fiscal_year", v."value_id"`)
      .bind(id),
    db.prepare(`SELECT ${ORIGIN.selectList} FROM ${ORIGIN.table} WHERE "origin_id" IN (SELECT "origin_id" FROM ${S.table} WHERE "sheet_id" = ?)`).bind(id),
    db.prepare(`SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" = ? ORDER BY "project_id"`).bind(id),
  ])
  const r = sheet!.results[0]
  if (!r) throw new ApiError(404, 'NOT_FOUND', `評価シートが見つかりません: ${id}`)
  return {
    sheet: withDerived(projectsOf(links!.results))(toRow(S.columns, r)),
    indicators: rows(I, indicators!.results),
    indicator_values: rows(V, values!.results),
    origins: rows(ORIGIN.table, origins!.results),
  } as unknown as SheetResult
}

export type SheetSearch = SearchQuery & { project_ids?: string[] }

export async function searchSheets(ctx: Ctx, input: SheetSearch): Promise<SheetSearchResult> {
  const { rows: found, ...rest } = await searchRows(EVALUATION_SHEET_SEARCH, ORIGIN, ctx, input, { extra: byProjects(input.project_ids) })
  const sheets = found.map((r) => Object.fromEntries(S.columns.map((c) => [c.name, r[c.name] ?? null])))
  const projects = await readProjects(ctx, sheets.map((r) => r.sheet_id as string))
  return { sheets: sheets.map(withDerived(projects)), ...rest } as unknown as SheetSearchResult
}

/** 条件に当たるシートの数を、方向性の区分ごとに数える（web の事業評価の A〜D の札。シートを全部は読まない）。並び・頁の入力は使わない */
export async function countSheets(ctx: Ctx, input: SheetSearch): Promise<SheetCountResult> {
  const T = EVALUATION_SHEET_SEARCH
  const where = withExtra(buildWhere(T, undefined, input.fiscal_year, input.where as never), byProjects(input.project_ids))
  const r = await ctx.db
    .prepare(`SELECT "direction_code", COUNT(*) AS n FROM ${T.table} WHERE ${where.sql} GROUP BY "direction_code" ORDER BY "direction_code"`)
    .bind(...where.params)
    .all<{ direction_code: string | null; n: number }>()
  return { counts: r.results.map((c) => ({ outlook: outlookOf(c.direction_code), size: Number(c.n) })) } as SheetCountResult
}
