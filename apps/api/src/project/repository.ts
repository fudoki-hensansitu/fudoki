// 事業の集約の問い合わせ。事業・年度・直下の事業は1つの batch（トランザクション）で読む。
// 評価シートは別の集約なので返さない（事業の ID で評価シートの検索から引く）。
import { z } from 'zod'
import { ApiError, MAX_BINDS } from '../shared/domain'
import { described, PROJECT_COLUMNS, PROJECT_SELECT_LIST, PROJECT_VIEW, PROJECT_YEAR_COLUMNS, PROJECT_YEAR_KEY_COLUMNS, PROJECT_YEAR_SEARCH, PROJECT_YEAR_SEARCH_BY_YEAR_KEY, PROJECT_YEAR_TABLE, toRow } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { MAX_CHILDREN } from './domain'

// 表の行。表（columns.json）の列と、表に写さず JOIN で引く列（columns.ts の PROJECT_COLUMNS・PROJECT_YEAR_COLUMNS）。
// 列の集合・型・null の可否・accepted_values は model.test.ts が照合する。

export const ProjectRow = z
  .strictObject(
    described(PROJECT_COLUMNS, {
      project_id: z.string(),
      jurisdiction_code: z.string(),
      name: z.string(),
      account_name: z.string(),
      first_year: z.int(),
      first_year_kind: z.enum(['confirmed', 'before_coverage']),
      last_year: z.int().nullable(),
      last_year_kind: z.enum(['confirmed', 'latest', 'unknown']),
      parent_project_id: z.string().nullable(),
    })
  )
  .meta({ id: 'ProjectRow', description: '事業（予算書・決算書の事業の行を年度をまたいでつないだもの。つなぎ方は風土記の判断）。' })

export const ProjectYearRow = z
  .strictObject(
    described(PROJECT_YEAR_COLUMNS, {
      project_year_id: z.string(),
      project_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      name: z.string(),
      account_name: z.string(),
      kan_name: z.string().nullable(),
      kou_name: z.string().nullable(),
      moku_name: z.string().nullable(),
      initial_expenditure_detail_id: z.string().nullable(),
      settlement_expenditure_detail_id: z.string().nullable(),
      initial_expenditure_subject_id: z.string().nullable(),
      settlement_expenditure_subject_id: z.string().nullable(),
      budget_yen: z.int().nullable(),
      settled_yen: z.int().nullable(),
    })
  )
  .meta({ id: 'ProjectYearRow', description: '事業の1年度（当初予算と決算の事業の行）。' })

export type ProjectRow = z.infer<typeof ProjectRow>
export type ProjectYearRow = z.infer<typeof ProjectYearRow>


const Y = PROJECT_YEAR_TABLE

/** 事業と、その年度・直下の事業 */
export async function getProject(ctx: Ctx, input: { project_id: string }): Promise<{ project: ProjectRow; years: ProjectYearRow[]; children: ProjectRow[] }> {
  const { db } = ctx
  const id = input.project_id
  const [root, years, children] = await db.batch([
    db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" = ?`).bind(id),
    db.prepare(`SELECT ${Y.selectList} FROM ${Y.table} WHERE "project_id" = ? ORDER BY "fiscal_year"`).bind(id),
    db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "parent_project_id" = ? ORDER BY "name", "project_id" LIMIT ?`).bind(id, MAX_CHILDREN),
  ])
  const r = root!.results[0]
  if (!r) throw new ApiError(404, 'NOT_FOUND', `事業が見つかりません: ${id}`)
  return {
    project: toRow(PROJECT_COLUMNS, r),
    years: years!.results.map((y) => toRow(Y.columns, y)),
    children: children!.results.map((c) => toRow(PROJECT_COLUMNS, c)),
  } as { project: ProjectRow; years: ProjectYearRow[]; children: ProjectRow[] }
}

/** 事業の年度を探す。条件には事業の始め・終え・親も使える（検索の中で事業と JOIN する）。行の事業は projects で返す */
export async function searchProjects(ctx: Ctx, input: SearchQuery): Promise<{ project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }> {
  const byYearKey = PROJECT_YEAR_KEY_COLUMNS.some((c) => (input.where as Record<string, { eq?: unknown } | undefined> | undefined)?.[c]?.eq !== undefined)
  const { rows, next_page_token } = await searchRows(byYearKey ? PROJECT_YEAR_SEARCH_BY_YEAR_KEY : PROJECT_YEAR_SEARCH, null, ctx, input)
  const years = rows.map((r) => Object.fromEntries(Y.columns.map((c) => [c.name, r[c.name] ?? null])))
  const ids = [...new Set(years.map((r) => r.project_id as string))].sort()
  const { db } = ctx
  const chunks = Array.from({ length: Math.ceil(ids.length / MAX_BINDS) }, (_, i) => ids.slice(i * MAX_BINDS, (i + 1) * MAX_BINDS))
  const found = chunks.length
    ? await db.batch(chunks.map((c) => db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" IN (${c.map(() => '?').join(', ')}) ORDER BY "project_id"`).bind(...c)))
    : []
  const projects = found.flatMap((r) => r.results.map((p) => toRow(PROJECT_COLUMNS, p as Record<string, unknown>)))
  return { project_years: years, projects, next_page_token } as { project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }
}
