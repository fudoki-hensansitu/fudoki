import type { z } from 'zod'
import type { EvaluationOrigin } from './domain'
import { COFOG_CODE_COLUMNS, selectList, type FiscalTable } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { buildWhere, searchRows, withExtra, type SearchQuery } from '../shared/repository/search'
import { outlookOf } from './domain'
import { jurisdictionParentOrAny } from '../jurisdiction/repository'
import { byProjects, EVALUATION_SHEET_TABLE, listEvaluationRoots, ORIGIN, S, sheetsOf, type SheetCountResult } from './repository'

const cofogOf = (subjectId: string) => `(SELECT k."cofog_code" FROM expenditure_subject k WHERE k."subject_id" = ${subjectId})`

export const EVALUATION_SHEET_SEARCH: FiscalTable = (() => {
  const columns = [...EVALUATION_SHEET_TABLE.columns, ...COFOG_CODE_COLUMNS]
  const own = EVALUATION_SHEET_TABLE.columns.map((c) => `x."${c.name}"`).join(', ')
  return {
    ...EVALUATION_SHEET_TABLE,
    table: `(SELECT ${own}, ${cofogOf('x."initial_expenditure_subject_id"')} AS "initial_cofog_code", ${cofogOf('x."settlement_expenditure_subject_id"')} AS "settlement_cofog_code" FROM evaluation_sheet x)`,
    columns,
    types: new Map(columns.map((c) => [c.name, c.type])),
    selectList: selectList(columns),
  }
})()

export type SheetSearch = SearchQuery & { project_ids?: string[] }

export type SheetCount = Pick<SearchQuery, 'fiscal_year' | 'where'> & { project_ids?: string[] }

export async function countSheets(ctx: Ctx, input: SheetCount): Promise<SheetCountResult> {
  const T = EVALUATION_SHEET_SEARCH
  const where = withExtra(buildWhere(T, undefined, input.fiscal_year, input.where as never), byProjects(input.project_ids))
  const r = await ctx.db
    .prepare(`SELECT "direction_code", COUNT(*) AS n FROM ${T.table} WHERE ${where.sql} GROUP BY "direction_code" ORDER BY "direction_code"`)
    .bind(...where.params)
    .all<{ direction_code: string | null; n: number }>()
  return { counts: r.results.map((c) => ({ outlook: outlookOf(c.direction_code), size: Number(c.n) })) } as SheetCountResult
}

export async function searchSheetResources(ctx: Ctx, input: SheetSearch) {
  const { rows: found, next_page_token, origins } = await searchRows(EVALUATION_SHEET_SEARCH, ORIGIN, ctx, input, { extra: byProjects(input.project_ids) })
  const raw = found.map((r) => Object.fromEntries(S.columns.map((c) => [c.name, r[c.name] ?? null])))
  return { sheets: await sheetsOf(ctx, raw), next_page_token, origins: (origins as Record<string, unknown>[]).map(({ origin_id, title, url, landing_url, sha256 }) => ({ origin_id, title, url, landing_url, sha256 }) as z.infer<typeof EvaluationOrigin>) }
}

export const listEvaluations = (ctx: Ctx, input: { jurisdiction_code: string; page_size: number; page_token?: string }) => listEvaluationRoots(ctx, input, jurisdictionParentOrAny(ctx, input.jurisdiction_code))
