import { z } from 'zod'
import { ApiError, FirstYearKind, LastYearKind, MAX_SEARCH_BINDS } from '../shared/domain'
import { COFOG_CODE_COLUMNS, columnsOf, described, pathExprs, primaryKeyOf, selectList, toRow, viewOf, type ColumnSpec, type ColumnType, type FiscalTable } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { PROJECT_TABLE, PROJECT_YEAR_BASE } from './repository'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { toProject, toProjectYear } from './domain'

const joined = (name: string, type: ColumnType, description: string, nullable = true): ColumnSpec => ({ name, type, description, nullable })

const PROJECT_YEAR_JOINED: ColumnSpec[] = [
  joined('jurisdiction_code', 'string', '全国地方公共団体コード（6桁）。事業（project）から引く。', false),
  joined('name', 'string', 'この年度の事業の名前（当初予算の表記を優先）。指した内訳の名前。', false),
  joined('account_name', 'string', '会計の名前。指した内訳の会計。', false),
  joined('kan_name', 'string', '款の名前。'),
  joined('kou_name', 'string', '項の名前。'),
  joined('moku_name', 'string', '目の名前。目の無い項の下の事業は NULL。'),
  joined('initial_expenditure_subject_id', 'string', '当初予算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。当初予算に無い年度は NULL。科目の分野（COFOG）はこの ID で科目から引く。'),
  joined('settlement_expenditure_subject_id', 'string', '決算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。決算に無い年度は NULL。'),
  joined('budget_yen', 'integer', '当初予算額（円）。当初予算書の事業の行の金額。'),
  joined('settled_yen', 'integer', '支出済額（円）。決算書の事業の行の金額。'),
]

const PROJECT_JOINED: ColumnSpec[] = [
  joined('name', 'string', '最新の年度の事業の名前（当初予算の表記を優先。所管課の【】・[] を含む出典の表記のまま）。', false),
  joined('account_name', 'string', '最新の年度の会計の名前。', false),
]

const columnOf = (table: string, name: string) => columnsOf(table).find((c) => c.name === name)!
const ordered = (table: string, joinedCols: ColumnSpec[], order: string[]) =>
  order.map((n) => joinedCols.find((c) => c.name === n) ?? columnOf(table, n))

export const PROJECT_YEAR_COLUMNS = ordered(PROJECT_YEAR_BASE, PROJECT_YEAR_JOINED, [
  'project_year_id', 'project_id', 'jurisdiction_code', 'fiscal_year', 'name', 'account_name', 'kan_name', 'kou_name', 'moku_name',
  'initial_expenditure_detail_id', 'settlement_expenditure_detail_id', 'initial_expenditure_subject_id', 'settlement_expenditure_subject_id',
  'budget_yen', 'settled_yen',
])
export const PROJECT_COLUMNS = ordered(PROJECT_TABLE, PROJECT_JOINED, [
  'project_id', 'jurisdiction_code', 'name', 'account_name', 'first_year', 'first_year_kind', 'last_year', 'last_year_kind', 'parent_project_id',
])

export const PROJECT_FILTER_COLUMNS = ['first_year', 'first_year_kind', 'last_year', 'last_year_kind', 'parent_project_id'] as const

const lineOf = (a: 'i' | 's', id: string) => {
  const path = pathExprs(`${a}k`, `${a}p`, `${a}g`)
  return {
    join: `LEFT JOIN expenditure_detail ${a} ON ${a}."detail_id" = ${id}
LEFT JOIN expenditure_subject ${a}k ON ${a}k."subject_id" = ${a}."subject_id"
LEFT JOIN expenditure ${a}e ON ${a}e."expenditure_id" = ${a}k."expenditure_id"
LEFT JOIN expenditure_subject ${a}p ON ${a}p."subject_id" = ${a}k."parent_subject_id"
LEFT JOIN expenditure_subject ${a}g ON ${a}g."subject_id" = ${a}p."parent_subject_id"`,
    name: `${a}."name"`,
    account_name: `${a}e."account_name"`,
    kan_name: path.kan_name,
    kou_name: path.kou_name,
    moku_name: path.moku_name,
  }
}
const lines = () => ({ i: lineOf('i', 'y."initial_expenditure_detail_id"'), s: lineOf('s', 'y."settlement_expenditure_detail_id"') })

const withoutIndex = (column: string) => `+${column}`

type ProjectYearJoin = 'project-first' | 'year-first'
const projectYearSelect = (extra = '', join: ProjectYearJoin = 'project-first') => {
  const { i, s } = lines()
  const fiscalYear = join === 'year-first' ? withoutIndex('y."fiscal_year"') : 'y."fiscal_year"'
  return `SELECT y."project_year_id", p."project_id", p."jurisdiction_code", ${fiscalYear} AS "fiscal_year",
  COALESCE(${i.name}, ${s.name}) AS "name", COALESCE(${i.account_name}, ${s.account_name}) AS "account_name",
  COALESCE(${i.kan_name}, ${s.kan_name}) AS "kan_name", COALESCE(${i.kou_name}, ${s.kou_name}) AS "kou_name", COALESCE(${i.moku_name}, ${s.moku_name}) AS "moku_name",
  y."initial_expenditure_detail_id", y."settlement_expenditure_detail_id",
  i."subject_id" AS "initial_expenditure_subject_id", s."subject_id" AS "settlement_expenditure_subject_id",
  i."amount_yen" AS "budget_yen", s."amount_yen" AS "settled_yen"${extra}
FROM ${join === 'year-first' ? `${PROJECT_YEAR_BASE} y CROSS JOIN ${PROJECT_TABLE} p` : `${PROJECT_TABLE} p CROSS JOIN ${PROJECT_YEAR_BASE} y`} ON y."project_id" = p."project_id"
${i.join}
${s.join}`
}

const PROJECT_YEAR_BY_ID = `(${projectYearSelect('', 'year-first')})`

export const PROJECT_YEAR_TABLE = viewOf('project_years', `(${projectYearSelect()})`, primaryKeyOf(PROJECT_YEAR_BASE), PROJECT_YEAR_COLUMNS)

const projectYearSearch = (join: ProjectYearJoin): FiscalTable => {
  const extra = [...PROJECT_FILTER_COLUMNS.map((n) => columnOf(PROJECT_TABLE, n)), ...COFOG_CODE_COLUMNS]
  const columns = [...PROJECT_YEAR_COLUMNS, ...extra]
  const select = PROJECT_FILTER_COLUMNS.map((n) => `, p."${n}"`).join('') + `, ik."cofog_code" AS "initial_cofog_code", sk."cofog_code" AS "settlement_cofog_code"`
  return viewOf('project_years', `(${projectYearSelect(select, join)})`, primaryKeyOf(PROJECT_YEAR_BASE), columns)
}

export const PROJECT_YEAR_SEARCH = projectYearSearch('project-first')
export const PROJECT_YEAR_SEARCH_BY_YEAR_KEY = projectYearSearch('year-first')
export const PROJECT_YEAR_KEY_COLUMNS = ['project_year_id', 'initial_expenditure_detail_id', 'settlement_expenditure_detail_id'] as const

const latestOf = (field: 'name' | 'account_name') => {
  const { i, s } = lines()
  return `(SELECT COALESCE(${i[field]}, ${s[field]}) FROM ${PROJECT_YEAR_BASE} y
  ${i.join}
  ${s.join}
  WHERE y."project_id" = p."project_id" ORDER BY y."fiscal_year" DESC LIMIT 1)`
}

export const PROJECT_VIEW = `(SELECT p."project_id", p."jurisdiction_code",
  ${latestOf('name')} AS "name", ${latestOf('account_name')} AS "account_name",
  p."first_year", p."first_year_kind", p."last_year", p."last_year_kind", p."parent_project_id"
FROM ${PROJECT_TABLE} p)`
export const PROJECT_SELECT_LIST = selectList(PROJECT_COLUMNS)

export const ProjectRow = z
  .strictObject(
    described(PROJECT_COLUMNS, {
      project_id: z.string(),
      jurisdiction_code: z.string(),
      name: z.string(),
      account_name: z.string(),
      first_year: z.int(),
      first_year_kind: FirstYearKind,
      last_year: z.int().nullable(),
      last_year_kind: LastYearKind,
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

export async function getProject(ctx: Ctx, input: { project_id: string }): Promise<{ project: ProjectRow; years: ProjectYearRow[] }> {
  const { db } = ctx
  const id = input.project_id
  const [root, years] = await db.batch([
    db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" = ?`).bind(id),
    db.prepare(`SELECT ${Y.selectList} FROM ${Y.table} WHERE "project_id" = ? ORDER BY "fiscal_year"`).bind(id),
  ])
  const r = root!.results[0]
  if (!r) throw new ApiError(404, 'NOT_FOUND', `事業が見つかりません: ${id}`)
  return {
    project: toRow(PROJECT_COLUMNS, r),
    years: years!.results.map((y) => toRow(Y.columns, y)),
  } as { project: ProjectRow; years: ProjectYearRow[] }
}

async function searchYears(ctx: Ctx, input: SearchQuery) {
  const byYearKey = PROJECT_YEAR_KEY_COLUMNS.some((c) => (input.where as Record<string, { eq?: unknown } | undefined> | undefined)?.[c]?.eq !== undefined)
  const { rows: keys, next_page_token } = await searchRows(byYearKey ? PROJECT_YEAR_SEARCH_BY_YEAR_KEY : PROJECT_YEAR_SEARCH, null, ctx, input, { keysOnly: true })
  const yearIds = keys.map((k) => k.project_year_id as string)
  const { db } = ctx
  const yearRows = yearIds.length
    ? (await db.prepare(`SELECT ${Y.selectList} FROM ${PROJECT_YEAR_BY_ID} WHERE "project_year_id" IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(yearIds)).all()).results
    : []
  const byId = new Map(yearRows.map((r) => [r.project_year_id as string, r]))
  const years = yearIds.flatMap((id) => (byId.has(id) ? [Object.fromEntries(Y.columns.map((c) => [c.name, (byId.get(id) as Record<string, unknown>)[c.name] ?? null]))] : []))
  return { years, next_page_token }
}

export async function searchProjects(ctx: Ctx, input: SearchQuery): Promise<{ project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }> {
  const { db } = ctx
  const { years, next_page_token } = await searchYears(ctx, input)
  const ids = [...new Set(years.map((r) => r.project_id as string))].sort()
  const chunks = Array.from({ length: Math.ceil(ids.length / MAX_SEARCH_BINDS) }, (_, i) => ids.slice(i * MAX_SEARCH_BINDS, (i + 1) * MAX_SEARCH_BINDS))
  const found = chunks.length
    ? await db.batch(chunks.map((c) => db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" IN (${c.map(() => '?').join(', ')}) ORDER BY "project_id"`).bind(...c)))
    : []
  const projects = found.flatMap((r) => r.results.map((p) => toRow(PROJECT_COLUMNS, p as Record<string, unknown>)))
  return { project_years: years, projects, next_page_token } as { project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }
}

export async function getProjectResource(ctx: Ctx, id: string) {
  const r = await ctx.db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" = ?`).bind(id).first<Record<string, unknown>>()
  if (!r) throw new ApiError(404, 'NOT_FOUND', `事業が見つかりません: ${id}`)
  return toProject(toRow(PROJECT_COLUMNS, r))
}

export async function listProjectYears(ctx: Ctx, id: string, input: { page_size: number; page_token?: string }) {
  const fp = ['list_project_years', id]
  const offset = await decodeToken(input.page_token, fp)
  const [root, years] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 FROM ${PROJECT_TABLE} WHERE "project_id" = ?`).bind(id),
    ctx.db.prepare(`SELECT ${Y.selectList} FROM ${Y.table} WHERE "project_id" = ? ORDER BY "fiscal_year", "project_year_id" LIMIT ? OFFSET ?`).bind(id, input.page_size + 1, offset),
  ])
  if (!root!.results[0]) throw new ApiError(404, 'NOT_FOUND', `事業が見つかりません: ${id}`)
  const found = years!.results as Record<string, unknown>[]
  return {
    project_years: found.slice(0, input.page_size).map((y) => toProjectYear(toRow(Y.columns, y))),
    next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export async function searchProjectYears(ctx: Ctx, input: SearchQuery) {
  const { years, next_page_token } = await searchYears(ctx, input)
  return { project_years: years.map(toProjectYear), next_page_token }
}
