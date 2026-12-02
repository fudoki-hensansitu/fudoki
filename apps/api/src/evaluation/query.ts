// 事業評価の集約の read model。評価シートの検索は、指した科目（歳出の集約の expenditure_subject）の COFOG でも絞る。
// 集約をまたいで読むのはこのファイルだけ（docs/adr/0055-api-layers-per-aggregate.md）。
import { COFOG_CODE_COLUMNS, selectList, type FiscalTable } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { buildWhere, searchRows, withExtra, type SearchQuery } from '../shared/repository/search'
import { outlookOf } from './domain'
import { byProjects, EVALUATION_SHEET_TABLE, ORIGIN, readProjects, S, withDerived, type SheetCountResult, type SheetSearchResult } from './repository'

const cofogOf = (subjectId: string) => `(SELECT k."cofog_code" FROM expenditure_subject k WHERE k."subject_id" = ${subjectId})`

/** 評価シートの検索の対象。行はシートの列だけを返し、条件には科目の COFOG も使える */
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
