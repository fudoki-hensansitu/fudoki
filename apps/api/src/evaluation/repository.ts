import { z } from 'zod'
import { ApiError, DEFAULT_PAGE_SIZE } from '../shared/domain'
import { columnsOf, described, fiscalTable, selectListOf, toRow } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import type { Condition } from '../shared/repository/search'
import { DirectionCode, Indicator, IndicatorValue, Outlook, outlookOf, toSheet, type Evaluation, type EvaluationSheet } from './domain'

export const EVALUATION_TABLE = 'evaluation'
export const EVALUATION_ORIGIN_TABLE = 'evaluation_origin'
export const EVALUATION_INDICATOR_TABLE = 'evaluation_indicator'
export const EVALUATION_INDICATOR_VALUE_TABLE = 'evaluation_indicator_value'
export const EVALUATION_SHEET_TABLE = fiscalTable('evaluation_sheets', 'evaluation_sheet')
export const EVALUATION_SHEET_PROJECT_TABLE = 'evaluation_sheet_project'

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
    outlook: Outlook,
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

export type SheetSearchResult = { sheets: SheetRow[]; next_page_token: string | null; origins: EvaluationOriginRow[] }
export type SheetCountResult = { counts: { outlook: z.infer<typeof Outlook>; size: number }[] }

export const ORIGIN = { table: EVALUATION_ORIGIN_TABLE, selectList: selectListOf(EVALUATION_ORIGIN_TABLE) }
export const S = EVALUATION_SHEET_TABLE
const rows = (table: string, results: Record<string, unknown>[]) => results.map((r) => toRow(columnsOf(table), r))
const L = EVALUATION_SHEET_PROJECT_TABLE
export const withOutlookAndProjects =
  (projects: Map<string, string[]>) =>
  <T extends Record<string, unknown>>(row: T) => ({
    ...row,
    outlook: outlookOf((row.direction_code as string | null) ?? null),
    project_ids: projects.get(row.sheet_id as string) ?? [],
  })

const LINKS_OF_SHEETS = `SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" IN (SELECT value FROM json_each(?)) ORDER BY "sheet_id", "project_id"`
const projectsOf = (results: Record<string, unknown>[]) => {
  const out = new Map<string, string[]>()
  for (const r of results) out.set(r.sheet_id as string, [...(out.get(r.sheet_id as string) ?? []), r.project_id as string])
  return out
}
export const readProjects = async (ctx: Ctx, sheetIds: string[]) =>
  sheetIds.length ? projectsOf((await ctx.db.prepare(LINKS_OF_SHEETS).bind(JSON.stringify(sheetIds)).all()).results) : new Map<string, string[]>()

export const byProjects = (projectIds: string[] | undefined): Condition | undefined =>
  projectIds ? { sql: `"sheet_id" IN (SELECT "sheet_id" FROM ${L} WHERE "project_id" IN (SELECT value FROM json_each(?)))`, params: [JSON.stringify(projectIds)] } : undefined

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

const ORIGIN_FIELDS = ['origin_id', 'title', 'url', 'landing_url', 'sha256']

async function evaluationsWhere(ctx: Ctx, where: string, params: unknown[], limit: number, offset: number): Promise<Evaluation[]> {
  const ordered = (columns: string) => `SELECT ${columns} FROM ${EVALUATION_TABLE} e WHERE ${where} ORDER BY e."jurisdiction_code", e."fiscal_year", e."evaluation_id" LIMIT ? OFFSET ?`
  const all = [...params, limit, offset]
  const [roots, origins] = await ctx.db.batch([
    ctx.db.prepare(ordered('e."evaluation_id", e."jurisdiction_code", e."fiscal_year"')).bind(...all),
    ctx.db
      .prepare(
        `SELECT o."evaluation_id", ${ORIGIN_FIELDS.map((c) => `o."${c}"`).join(', ')} FROM (${ordered('e."evaluation_id"')}) p ` +
          `JOIN ${EVALUATION_ORIGIN_TABLE} o ON o."evaluation_id" = p."evaluation_id" ORDER BY o."evaluation_id", o."origin_id"`
      )
      .bind(...all),
  ])
  const byRoot = new Map<string, Record<string, unknown>[]>()
  for (const { evaluation_id, ...o } of origins!.results as Record<string, unknown>[]) {
    const key = evaluation_id as string
    byRoot.set(key, [...(byRoot.get(key) ?? []), o])
  }
  return (roots!.results as Record<string, unknown>[]).map((r) => ({ ...r, origins: byRoot.get(r.evaluation_id as string) ?? [] }) as Evaluation)
}

export async function listEvaluationRoots(ctx: Ctx, input: { jurisdiction_code?: string; page_size: number; page_token?: string }) {
  const code = input.jurisdiction_code
  const fp = ['evaluations', code ?? null]
  const offset = await decodeToken(input.page_token, fp)
  const found = await evaluationsWhere(ctx, code === undefined ? '1 = 1' : 'e."jurisdiction_code" = ?', code === undefined ? [] : [code], input.page_size + 1, offset)
  return { evaluations: found.slice(0, input.page_size), next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null }
}

export async function getEvaluationRoot(ctx: Ctx, id: string) {
  const [found] = await evaluationsWhere(ctx, 'e."evaluation_id" = ?', [id], 1, 0)
  if (!found) throw new ApiError(404, 'NOT_FOUND', `事業評価が見つかりません: ${id}`)
  return found
}

const ID_LIST = 'SELECT value FROM json_each(?)'

export async function sheetsOf(ctx: Ctx, raw: Record<string, unknown>[]): Promise<EvaluationSheet[]> {
  if (!raw.length) return []
  const ids = JSON.stringify(raw.map((r) => r.sheet_id))
  const I = EVALUATION_INDICATOR_TABLE
  const V = EVALUATION_INDICATOR_VALUE_TABLE
  const [links, indicators, values] = await ctx.db.batch([
    ctx.db.prepare(`SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" IN (${ID_LIST}) ORDER BY "sheet_id", "project_id"`).bind(ids),
    ctx.db.prepare(`SELECT ${selectListOf(I)} FROM ${I} WHERE "sheet_id" IN (${ID_LIST}) ORDER BY "sheet_id", "position", "indicator_id"`).bind(ids),
    ctx.db
      .prepare(`SELECT v."indicator_id", v."fiscal_year", v."target_text", v."actual_text" FROM ${V} v JOIN ${I} i ON i."indicator_id" = v."indicator_id" WHERE i."sheet_id" IN (${ID_LIST}) ORDER BY v."indicator_id", v."fiscal_year", v."value_id"`)
      .bind(ids),
  ])
  const projects = projectsOf(links!.results)
  const valuesOf = new Map<string, z.infer<typeof IndicatorValue>[]>()
  for (const v of values!.results as Record<string, unknown>[]) {
    const key = v.indicator_id as string
    valuesOf.set(key, [...(valuesOf.get(key) ?? []), { fiscal_year: v.fiscal_year as number, target: v.target_text as string | null, actual: v.actual_text as string | null }])
  }
  const indicatorsOf = new Map<string, z.infer<typeof Indicator>[]>()
  for (const i of indicators!.results as Record<string, unknown>[]) {
    const key = i.sheet_id as string
    const indicator = {
      indicator_id: i.indicator_id as string,
      name: i.name as string | null,
      unit: i.unit as string | null,
      definition: i.definition as string | null,
      final_target: i.final_target_text as string | null,
      final_target_year: i.final_target_year_text as string | null,
      values: valuesOf.get(i.indicator_id as string) ?? [],
    }
    indicatorsOf.set(key, [...(indicatorsOf.get(key) ?? []), indicator])
  }
  return raw.map((r) => toSheet(r, projects.get(r.sheet_id as string) ?? [], indicatorsOf.get(r.sheet_id as string) ?? []))
}

export async function listSheets(ctx: Ctx, evaluationId: string, input: { page_size: number; page_token?: string }) {
  const fp = ['list_evaluation_sheets', evaluationId]
  const offset = await decodeToken(input.page_token, fp)
  const [root, sheets] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 FROM ${EVALUATION_TABLE} WHERE "evaluation_id" = ?`).bind(evaluationId),
    ctx.db.prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "evaluation_id" = ? ORDER BY "origin_id", "page", "sheet_id" LIMIT ? OFFSET ?`).bind(evaluationId, input.page_size + 1, offset),
  ])
  if (!root!.results[0]) throw new ApiError(404, 'NOT_FOUND', `事業評価が見つかりません: ${evaluationId}`)
  const found = rows(S.table, sheets!.results as Record<string, unknown>[])
  return {
    sheets: await sheetsOf(ctx, found.slice(0, input.page_size)),
    next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export async function getSheetResource(ctx: Ctx, id: string) {
  const r = await ctx.db.prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "sheet_id" = ?`).bind(id).first<Record<string, unknown>>()
  if (!r) throw new ApiError(404, 'NOT_FOUND', `評価シートが見つかりません: ${id}`)
  const [sheet] = await sheetsOf(ctx, [toRow(S.columns, r)])
  return sheet!
}
