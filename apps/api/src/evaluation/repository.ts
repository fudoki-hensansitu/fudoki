import { z } from 'zod'
import { ANY_ID, ApiError, notFound, nameOf } from '../shared/domain'
import { columnsOf, fiscalTable, selectListOf, toRow } from '../shared/repository/columns'
import type { Ctx, ParentCheck, Statement } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { Indicator, IndicatorValue, Outlook, toEvaluation, toSheet, type Evaluation, type EvaluationSheet, type EvaluationSheetText } from './domain'

export const EVALUATION_TABLE = 'evaluation'
export const EVALUATION_ORIGIN_TABLE = 'evaluation_origin'
export const EVALUATION_INDICATOR_TABLE = 'evaluation_indicator'
export const EVALUATION_INDICATOR_VALUE_TABLE = 'evaluation_indicator_value'
export const EVALUATION_SHEET_TABLE = fiscalTable('evaluation_sheets', 'evaluation_sheet')
export const EVALUATION_SHEET_PROJECT_TABLE = 'evaluation_sheet_project'
const PAGE_TEXT_TABLE = 'source_page_text'

export type SheetCountResult = { counts: { outlook: z.infer<typeof Outlook>; size: number }[] }

export const ORIGIN = { table: EVALUATION_ORIGIN_TABLE, columns: ['origin_id', 'title', 'url', 'landing_url', 'sha256', 'url_unavailable_since'] }
export const S = EVALUATION_SHEET_TABLE
const rows = (table: string, results: Record<string, unknown>[]) => results.map((r) => toRow(columnsOf(table), r))
const L = EVALUATION_SHEET_PROJECT_TABLE
const projectsOf = (results: Record<string, unknown>[]) => {
  const out = new Map<string, string[]>()
  for (const r of results) out.set(r.sheet_id as string, [...(out.get(r.sheet_id as string) ?? []), r.project_id as string])
  return out
}

const ORIGIN_FIELDS = ['origin_id', 'title', 'url', 'landing_url', 'sha256', 'url_unavailable_since']

async function evaluationsWhere(ctx: Ctx, where: string, params: unknown[], limit: number, offset: number, parent?: ParentCheck): Promise<Evaluation[]> {
  const ordered = (columns: string) => `SELECT ${columns} FROM ${EVALUATION_TABLE} e WHERE ${where} ORDER BY e."jurisdiction_code", e."fiscal_year", e."evaluation_id" LIMIT ? OFFSET ?`
  const all = [...params, limit, offset]
  const [roots, origins, found] = await ctx.db.batch([
    ctx.db.prepare(ordered('e."evaluation_id", e."jurisdiction_code", e."fiscal_year"')).bind(...all),
    ctx.db
      .prepare(
        `SELECT o."evaluation_id", ${ORIGIN_FIELDS.map((c) => `o."${c}"`).join(', ')} FROM (${ordered('e."evaluation_id"')}) p ` +
          `JOIN ${EVALUATION_ORIGIN_TABLE} o ON o."evaluation_id" = p."evaluation_id" ORDER BY o."evaluation_id", o."origin_id"`
      )
      .bind(...all),
    ...(parent ? [parent.found] : []),
  ])
  if (parent && found!.results.length === 0) throw parent.notFound()
  const byRoot = new Map<string, Record<string, unknown>[]>()
  for (const { evaluation_id, ...o } of origins!.results as Record<string, unknown>[]) {
    const key = evaluation_id as string
    byRoot.set(key, [...(byRoot.get(key) ?? []), o])
  }
  return (roots!.results as Record<string, unknown>[]).map((r) => toEvaluation({ ...r, origins: byRoot.get(r.evaluation_id as string) ?? [] }))
}

export async function listEvaluationRoots(ctx: Ctx, input: { jurisdiction_code: string; page_size: number; page_token?: string }, parent: ParentCheck | null) {
  const code = input.jurisdiction_code
  const any = code === ANY_ID
  const fp = ['evaluations', code]
  const offset = await decodeToken(input.page_token, fp)
  const found = await evaluationsWhere(ctx, any ? '1 = 1' : 'e."jurisdiction_code" = ?', any ? [] : [code], input.page_size + 1, offset, parent ?? undefined)
  return { evaluations: found.slice(0, input.page_size), next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null }
}

export async function getEvaluationRoot(ctx: Ctx, jurisdiction: string, id: string) {
  const [found] = await evaluationsWhere(ctx, 'e."evaluation_id" = ? AND e."jurisdiction_code" = ?', [id, jurisdiction], 1, 0)
  if (!found) throw notFound('事業評価', nameOf('evaluation', jurisdiction, id))
  return found
}

export async function getSheetText(ctx: Ctx, [jurisdiction, evaluationId, sheetId]: readonly [string, string, string], requestedPage?: number): Promise<EvaluationSheetText> {
  const sheet = nameOf('evaluation_sheet', jurisdiction, evaluationId, sheetId)
  const found = await ctx.db
    .prepare(
      `SELECT s."page" AS "sheet_page", ${ORIGIN_FIELDS.map((c) => `o."${c}"`).join(', ')} FROM ${S.table} s ` +
        `JOIN ${EVALUATION_ORIGIN_TABLE} o ON o."origin_id" = s."origin_id" WHERE s."sheet_id" = ? AND s."evaluation_id" = ? AND s."jurisdiction_code" = ?`
    )
    .bind(sheetId, evaluationId, jurisdiction)
    .first<EvaluationSheetText['origin'] & { sheet_page: number }>()
  if (!found) throw notFound('評価シート', sheet)
  const { sheet_page, ...origin } = found
  const page = requestedPage ?? sheet_page
  const [count, texts] = await ctx.db.batch([
    ctx.db.prepare(`SELECT MAX("page") AS "page_count" FROM ${PAGE_TEXT_TABLE} WHERE "sha256" = ?`).bind(origin.sha256),
    ctx.db.prepare(`SELECT "text", "truncated" FROM ${PAGE_TEXT_TABLE} WHERE "sha256" = ? AND "page" = ?`).bind(origin.sha256, page),
  ])
  const pageCount = (count!.results[0] as { page_count: number | null } | undefined)?.page_count
  if (!pageCount) throw new ApiError('PAGE_TEXT_MISSING', `この資料は文字を抜き出せていません。公式の資料を確認してください: ${origin.landing_url ?? origin.url}`, { metadata: { url: origin.landing_url ?? origin.url } })
  if (page > pageCount) throw new ApiError('PAGE_OUT_OF_RANGE', `この資料は ${pageCount} 頁までです`, { metadata: { page_count: String(pageCount) } })
  const row = texts!.results[0] as { text: string; truncated: number } | undefined
  return { sheet, page, page_count: pageCount, text: row?.text ?? '', truncated: Boolean(row?.truncated), origin }
}

export const ID_LIST = 'SELECT value FROM json_each(?)'

export type SubjectExpenditures = (subjectIds: string) => Statement

export async function sheetsOf(ctx: Ctx, raw: Record<string, unknown>[], subjectExpenditures: SubjectExpenditures): Promise<EvaluationSheet[]> {
  if (!raw.length) return []
  const ids = JSON.stringify(raw.map((r) => r.sheet_id))
  const subjectIds = JSON.stringify([...new Set(raw.flatMap((r) => [r.initial_expenditure_subject_id, r.settlement_expenditure_subject_id]).filter((id) => id != null))])
  const I = EVALUATION_INDICATOR_TABLE
  const V = EVALUATION_INDICATOR_VALUE_TABLE
  const [links, indicators, values, subjects] = await ctx.db.batch([
    ctx.db.prepare(`SELECT "sheet_id", "project_id" FROM ${L} WHERE "sheet_id" IN (${ID_LIST}) ORDER BY "sheet_id", "project_id"`).bind(ids),
    ctx.db.prepare(`SELECT ${selectListOf(I)} FROM ${I} WHERE "sheet_id" IN (${ID_LIST}) ORDER BY "sheet_id", "position", "indicator_id"`).bind(ids),
    ctx.db
      .prepare(`SELECT v."indicator_id", v."fiscal_year", v."target_text", v."actual_text" FROM ${V} v JOIN ${I} i ON i."indicator_id" = v."indicator_id" WHERE i."sheet_id" IN (${ID_LIST}) ORDER BY v."indicator_id", v."fiscal_year", v."value_id"`)
      .bind(ids),
    subjectExpenditures(subjectIds),
  ])
  const expenditureOf = new Map((subjects!.results as { subject_id: string; expenditure_id: string }[]).map((r) => [r.subject_id, r.expenditure_id]))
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
      display_name: i.name as string | null,
      unit: i.unit as string | null,
      definition: i.definition as string | null,
      final_target: i.final_target_text as string | null,
      final_target_year: i.final_target_year_text as string | null,
      values: valuesOf.get(i.indicator_id as string) ?? [],
    }
    indicatorsOf.set(key, [...(indicatorsOf.get(key) ?? []), indicator])
  }
  return raw.map((r) => toSheet(r, projects.get(r.sheet_id as string) ?? [], indicatorsOf.get(r.sheet_id as string) ?? [], expenditureOf))
}

export async function listSheets(ctx: Ctx, [jurisdiction, evaluationId]: readonly [string, string], input: { page_size: number; page_token?: string }, subjectExpenditures: SubjectExpenditures) {
  const fp = ['list_evaluation_sheets', jurisdiction, evaluationId]
  const offset = await decodeToken(input.page_token, fp)
  const [root, sheets] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 FROM ${EVALUATION_TABLE} WHERE "evaluation_id" = ? AND "jurisdiction_code" = ?`).bind(evaluationId, jurisdiction),
    ctx.db.prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "evaluation_id" = ? ORDER BY "origin_id", "page", "sheet_id" LIMIT ? OFFSET ?`).bind(evaluationId, input.page_size + 1, offset),
  ])
  if (!root!.results[0]) throw notFound('事業評価', nameOf('evaluation', jurisdiction, evaluationId))
  const found = rows(S.table, sheets!.results as Record<string, unknown>[])
  return {
    sheets: await sheetsOf(ctx, found.slice(0, input.page_size), subjectExpenditures),
    next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export async function getSheetResource(ctx: Ctx, [jurisdiction, evaluationId, id]: readonly [string, string, string], subjectExpenditures: SubjectExpenditures) {
  const r = await ctx.db
    .prepare(`SELECT ${S.selectList} FROM ${S.table} WHERE "sheet_id" = ? AND "evaluation_id" = ? AND "jurisdiction_code" = ?`)
    .bind(id, evaluationId, jurisdiction)
    .first<Record<string, unknown>>()
  if (!r) throw notFound('評価シート', nameOf('evaluation_sheet', jurisdiction, evaluationId, id))
  const [sheet] = await sheetsOf(ctx, [toRow(S.columns, r)], subjectExpenditures)
  return sheet!
}
