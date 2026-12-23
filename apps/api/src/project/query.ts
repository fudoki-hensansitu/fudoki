import { ANY_ID, ApiError } from '../shared/domain'
import { columnsOf, PATH_COLUMNS, pathExprs, primaryKeyOf, selectList, toRow, viewOf, type ColumnSpec, type ColumnType, type FiscalTable } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { searchOrdered, WALKS } from '../shared/repository/ordered'
import { startsFromSubject, type SearchQuery } from '../shared/repository/search'
import { parentCondition } from '../shared/repository/tree'
import { PROJECT_TABLE, PROJECT_YEAR_BASE } from './repository'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { jurisdictionParent } from '../jurisdiction/repository'
import { toProject, toProjectYear } from './domain'

const joined = (name: string, type: ColumnType, description: string, nullable = true): ColumnSpec => ({ name, type, description, nullable })

const PROJECT_YEAR_JOINED: ColumnSpec[] = [
  joined('jurisdiction_code', 'string', '全国地方公共団体コード（6桁）。事業（project）から引く。', false),
  joined('display_name', 'string', 'この年度の事業の名前（当初予算の表記を優先）。指した内訳の名前。', false),
  joined('account_name', 'string', '会計の名前。指した内訳の会計。', false),
  joined('kan_code', 'string', '事業の行が載る款の出典の番号。当初予算の行を優先。印字が無ければ NULL。'),
  joined('kan_name', 'string', '事業の行が載る款の出典の名称。当初予算の行を優先。', false),
  joined('kou_code', 'string', '項の出典の番号。款の直下の目の下の事業と、印字が無ければ NULL。'),
  joined('kou_name', 'string', '項の出典の名称。款の直下の目の下の事業は NULL。'),
  joined('moku_code', 'string', '目の出典の番号。目の無い項の下の事業と、印字が無ければ NULL。'),
  joined('moku_name', 'string', '目の出典の名称。目の無い項の下の事業は NULL。'),
  joined('initial_expenditure_subject_id', 'string', '当初予算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。当初予算に無い年度は NULL。'),
  joined('settlement_expenditure_subject_id', 'string', '決算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。決算に無い年度は NULL。'),
  joined('initial_expenditure_id', 'string', '当初予算書の事業の行が載る歳出（expenditure の expenditure_id）。当初予算に無い年度は NULL。'),
  joined('settlement_expenditure_id', 'string', '決算書の事業の行が載る歳出（expenditure の expenditure_id）。決算に無い年度は NULL。'),
  joined('budget_yen', 'integer', '当初予算額（円）。当初予算書の事業の行の金額。'),
  joined('settled_yen', 'integer', '支出済額（円）。決算書の事業の行の金額。'),
]

const PROJECT_JOINED: ColumnSpec[] = [
  joined('display_name', 'string', '最新の年度の事業の名前（当初予算の表記を優先。所管課の【】・[] を含む出典の表記のまま）。', false),
  joined('account_name', 'string', '最新の年度の会計の名前。', false),
]

const columnOf = (table: string, name: string) => columnsOf(table).find((c) => c.name === name)!
const ordered = (table: string, joinedCols: ColumnSpec[], order: string[]) =>
  order.map((n) => joinedCols.find((c) => c.name === n) ?? columnOf(table, n))

export const PROJECT_YEAR_COLUMNS = ordered(PROJECT_YEAR_BASE, PROJECT_YEAR_JOINED, [
  'project_year_id', 'project_id', 'jurisdiction_code', 'fiscal_year', 'display_name', 'account_name', 'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name',
  'initial_expenditure_detail_id', 'settlement_expenditure_detail_id', 'initial_expenditure_subject_id', 'settlement_expenditure_subject_id',
  'initial_expenditure_id', 'settlement_expenditure_id', 'budget_yen', 'settled_yen',
])
export const PROJECT_COLUMNS = ordered(PROJECT_TABLE, PROJECT_JOINED, [
  'project_id', 'jurisdiction_code', 'display_name', 'account_name', 'first_year', 'first_year_kind', 'last_year', 'last_year_kind', 'parent_project_id',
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
    path,
  }
}
const lines = () => ({ i: lineOf('i', 'y."initial_expenditure_detail_id"'), s: lineOf('s', 'y."settlement_expenditure_detail_id"') })

const pathSelect = (i: ReturnType<typeof lineOf>, s: ReturnType<typeof lineOf>) =>
  PATH_COLUMNS.map((f) => `CASE WHEN i."detail_id" IS NOT NULL THEN ${i.path[f]} ELSE ${s.path[f]} END AS "${f}"`).join(', ')

const withoutIndex = (column: string) => `+${column}`

type Kind = 'initial' | 'settlement'
type ProjectYearStart = 'project' | 'year' | 'settled_yen'
const projectYearSelect = (extra = '', start: ProjectYearStart = 'project') => {
  const { i, s } = lines()
  const project = `CROSS JOIN ${PROJECT_TABLE} p ON p."project_id" = y."project_id"`
  const settled = (column: string) => `${start === 'settled_yen' ? 'w' : 's'}."${column}"`
  const from = {
    project: `${PROJECT_TABLE} p CROSS JOIN ${PROJECT_YEAR_BASE} y ON y."project_id" = p."project_id"`,
    year: `${PROJECT_YEAR_BASE} y`,
    settled_yen: `expenditure_detail w CROSS JOIN expenditure r ON r."expenditure_id" = w."expenditure_id" AND r."document_kind" = 'settlement' CROSS JOIN ${PROJECT_YEAR_BASE} y ON y."settlement_expenditure_detail_id" = w."detail_id"`,
  }[start]
  return `SELECT y."project_year_id", p."project_id", p."jurisdiction_code", ${start === 'project' ? 'y."fiscal_year"' : withoutIndex('y."fiscal_year"')} AS "fiscal_year",
  COALESCE(${i.name}, ${s.name}) AS "display_name", COALESCE(${i.account_name}, ${s.account_name}) AS "account_name",
  ${pathSelect(i, s)},
  y."initial_expenditure_detail_id", y."settlement_expenditure_detail_id",
  i."subject_id" AS "initial_expenditure_subject_id", s."subject_id" AS "settlement_expenditure_subject_id",
  i."expenditure_id" AS "initial_expenditure_id", ${settled('expenditure_id')} AS "settlement_expenditure_id",
  i."amount_yen" AS "budget_yen", ${settled('amount_yen')} AS "settled_yen"${extra}
FROM ${from}
${i.join}
${s.join}
${start === 'project' ? '' : project}${start === 'settled_yen' ? `\nWHERE w."breakdown" = 'project' AND w."amount_yen" IS NOT NULL` : ''}`
}

const PROJECT_YEAR_BY_ID = `(${projectYearSelect('', 'year')})`

export const PROJECT_YEAR_TABLE = viewOf('project_years', `(${projectYearSelect()})`, primaryKeyOf(PROJECT_YEAR_BASE), PROJECT_YEAR_COLUMNS)

const projectYearSearch = (start: ProjectYearStart): FiscalTable => {
  const columns = [...PROJECT_YEAR_COLUMNS, ...PROJECT_FILTER_COLUMNS.map((n) => columnOf(PROJECT_TABLE, n))]
  const select = PROJECT_FILTER_COLUMNS.map((n) => `, p."${n}"`).join('')
  return viewOf('project_years', `(${projectYearSelect(select, start)})`, primaryKeyOf(PROJECT_YEAR_BASE), columns)
}

export const PROJECT_YEAR_SEARCH: FiscalTable = { ...projectYearSearch('project'), sortColumns: ['budget_yen', 'settled_yen'] }
export const PROJECT_YEAR_SEARCH_BY_YEAR_KEY = projectYearSearch('year')
export const PROJECT_YEAR_KEY_COLUMNS = ['project_year_id', 'initial_expenditure_detail_id', 'settlement_expenditure_detail_id'] as const
const PROJECT_KEY_COLUMNS = ['jurisdiction_code', 'project_id', 'parent_project_id'] as const

const projectYearsOfLines = (kind: Kind, start: 'expenditure' | 'subject' | 'amount_yen' = 'expenditure') => {
  const initial = kind === 'initial'
  const parents = `LEFT JOIN expenditure_subject kp ON kp."subject_id" = k."parent_subject_id"
LEFT JOIN expenditure_subject kg ON kg."subject_id" = kp."parent_subject_id"`
  const from = {
    expenditure: 'expenditure e CROSS JOIN expenditure_detail x ON x."expenditure_id" = e."expenditure_id"',
    subject: `expenditure e CROSS JOIN expenditure_subject k ON k."expenditure_id" = e."expenditure_id"
${parents}
CROSS JOIN expenditure_detail x ON x."subject_id" = k."subject_id"`,
    amount_yen: 'expenditure_detail x CROSS JOIN expenditure e ON x."expenditure_id" = e."expenditure_id"',
  }[start]
  const path = pathExprs('k', 'kp', 'kg')
  const settled = (column: string) => `${initial ? 's' : 'x'}."${column}"`
  const budgeted = (column: string) => (initial ? `x."${column}"` : 'NULL')
  return `SELECT y."project_year_id", y."project_id", e."jurisdiction_code", e."fiscal_year", x."name" AS "display_name", e."account_name",
  ${PATH_COLUMNS.map((f) => `${path[f]} AS "${f}"`).join(', ')},
  y."initial_expenditure_detail_id", y."settlement_expenditure_detail_id",
  ${budgeted('subject_id')} AS "initial_expenditure_subject_id", ${settled('subject_id')} AS "settlement_expenditure_subject_id",
  ${budgeted('expenditure_id')} AS "initial_expenditure_id", ${settled('expenditure_id')} AS "settlement_expenditure_id",
  ${budgeted('amount_yen')} AS "budget_yen", ${settled('amount_yen')} AS "settled_yen",
  ${PROJECT_FILTER_COLUMNS.map((n) => `p."${n}"`).join(', ')}
FROM ${from} AND x."breakdown" = 'project'
CROSS JOIN ${PROJECT_YEAR_BASE} y ON y."${kind}_expenditure_detail_id" = x."detail_id"${initial ? '' : ' AND y."initial_expenditure_detail_id" IS NULL'}
${initial ? 'LEFT JOIN expenditure_detail s ON s."detail_id" = y."settlement_expenditure_detail_id"' : ''}
LEFT JOIN ${PROJECT_TABLE} p ON p."project_id" = y."project_id"
${start === 'subject' ? '' : `LEFT JOIN expenditure_subject k ON k."subject_id" = x."subject_id"\n${parents}`}
WHERE e."document_kind" = '${kind}'${start === 'amount_yen' ? ' AND x."amount_yen" IS NOT NULL' : ''}`
}

export const PROJECT_YEAR_SEARCH_BY_LINE: FiscalTable = { ...PROJECT_YEAR_SEARCH, table: `(${projectYearsOfLines('initial')} UNION ALL ${projectYearsOfLines('settlement')})` }
export const PROJECT_YEAR_SEARCH_BY_SUBJECT: FiscalTable = { ...PROJECT_YEAR_SEARCH, table: `(${projectYearsOfLines('initial', 'subject')} UNION ALL ${projectYearsOfLines('settlement', 'subject')})` }

export function projectYearSearchOf(input: SearchQuery, parent: readonly [string, string]): FiscalTable {
  const where = input.where as Record<string, { eq?: unknown } | undefined> | undefined
  const narrowed = (columns: readonly string[]) => columns.some((c) => where?.[c]?.eq !== undefined)
  if (narrowed(PROJECT_YEAR_KEY_COLUMNS)) return PROJECT_YEAR_SEARCH_BY_YEAR_KEY
  if (parent.some((id) => id !== ANY_ID) || narrowed(PROJECT_KEY_COLUMNS)) return PROJECT_YEAR_SEARCH
  return startsFromSubject(input) ? PROJECT_YEAR_SEARCH_BY_SUBJECT : PROJECT_YEAR_SEARCH_BY_LINE
}

export const PROJECT_YEARS_BY_AMOUNT = {
  budget_yen: { ...PROJECT_YEAR_SEARCH, table: `(${projectYearsOfLines('initial', 'amount_yen')})` },
  settled_yen: projectYearSearch('settled_yen'),
}

const PROJECT_LINES = { rows: 'expenditure_detail', lines: `"breakdown" = 'project'` }

export async function searchProjectYearKeys(ctx: Ctx, input: SearchQuery, parent: readonly [string, string], walks = WALKS) {
  const all = projectYearSearchOf(input, parent)
  const { rows, next_page_token } = await searchOrdered(
    input,
    {
      name: 'search_project_years',
      parent,
      extra: parentCondition([['jurisdiction_code', parent[0]], ['project_id', parent[1]]]),
      all,
      byId: { rows: PROJECT_YEAR_BASE, table: PROJECT_YEAR_SEARCH_BY_YEAR_KEY },
      byAmount: {
        budget_yen: { expenditure: 'initial_expenditure_id', table: PROJECT_YEARS_BY_AMOUNT.budget_yen, ...PROJECT_LINES },
        settled_yen: { expenditure: 'settlement_expenditure_id', table: PROJECT_YEARS_BY_AMOUNT.settled_yen, ...PROJECT_LINES },
      },
      walks: all === PROJECT_YEAR_SEARCH_BY_LINE || all === PROJECT_YEAR_SEARCH_BY_SUBJECT ? walks : null,
    },
    async (keys) => (await ctx.db.prepare(keys.sql).bind(...keys.params).all()).results
  )
  return { keys: rows.map((r) => r.project_year_id as string), next_page_token }
}

const latestOf = (field: 'name' | 'account_name') => {
  const { i, s } = lines()
  return `(SELECT COALESCE(${i[field]}, ${s[field]}) FROM ${PROJECT_YEAR_BASE} y
  ${i.join}
  ${s.join}
  WHERE y."project_id" = p."project_id" ORDER BY y."fiscal_year" DESC LIMIT 1)`
}

export const PROJECT_VIEW = `(SELECT p."project_id", p."jurisdiction_code",
  ${latestOf('name')} AS "display_name", ${latestOf('account_name')} AS "account_name",
  p."first_year", p."first_year_kind", p."last_year", p."last_year_kind", p."parent_project_id"
FROM ${PROJECT_TABLE} p)`
export const PROJECT_SELECT_LIST = selectList(PROJECT_COLUMNS)

const Y = PROJECT_YEAR_TABLE

async function searchYears(ctx: Ctx, input: SearchQuery, parent: readonly [string, string]) {
  const { keys: yearIds, next_page_token } = await searchProjectYearKeys(ctx, input, parent)
  const { db } = ctx
  const yearRows = yearIds.length
    ? (await db.prepare(`SELECT ${Y.selectList} FROM ${PROJECT_YEAR_BY_ID} WHERE "project_year_id" IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(yearIds)).all()).results
    : []
  const byId = new Map(yearRows.map((r) => [r.project_year_id as string, r]))
  const years = yearIds.flatMap((id) => (byId.has(id) ? [Object.fromEntries(Y.columns.map((c) => [c.name, (byId.get(id) as Record<string, unknown>)[c.name] ?? null]))] : []))
  return { years, next_page_token }
}

const projectNotFound = (jurisdiction: string, id: string) => new ApiError(404, 'NOT_FOUND', `事業が見つかりません: jurisdictions/${jurisdiction}/projects/${id}`)

export async function getProjectResource(ctx: Ctx, [jurisdiction, id]: readonly [string, string]) {
  const r = await ctx.db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" = ? AND "jurisdiction_code" = ?`).bind(id, jurisdiction).first<Record<string, unknown>>()
  if (!r) throw projectNotFound(jurisdiction, id)
  return toProject(toRow(PROJECT_COLUMNS, r))
}

export async function listProjects(ctx: Ctx, code: string, input: { page_size: number; page_token?: string }) {
  const parent = jurisdictionParent(ctx, code)
  const fp = ['list_projects', code]
  const offset = await decodeToken(input.page_token, fp)
  const [found, projects] = await ctx.db.batch([
    parent.found,
    ctx.db
      .prepare(
        `SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" IN ` +
          `(SELECT "project_id" FROM ${PROJECT_TABLE} WHERE "jurisdiction_code" = ? ORDER BY "project_id" LIMIT ? OFFSET ?) ORDER BY "project_id"`
      )
      .bind(code, input.page_size + 1, offset),
  ])
  if (!found!.results[0]) throw parent.notFound()
  const rows = projects!.results as Record<string, unknown>[]
  return {
    projects: rows.slice(0, input.page_size).map((r) => toProject(toRow(PROJECT_COLUMNS, r))),
    next_page_token: rows.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export async function listProjectYears(ctx: Ctx, [jurisdiction, id]: readonly [string, string], input: { page_size: number; page_token?: string }) {
  const fp = ['list_project_years', jurisdiction, id]
  const offset = await decodeToken(input.page_token, fp)
  const [root, years] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 FROM ${PROJECT_TABLE} WHERE "project_id" = ? AND "jurisdiction_code" = ?`).bind(id, jurisdiction),
    ctx.db.prepare(`SELECT ${Y.selectList} FROM ${Y.table} WHERE "project_id" = ? ORDER BY "fiscal_year", "project_year_id" LIMIT ? OFFSET ?`).bind(id, input.page_size + 1, offset),
  ])
  if (!root!.results[0]) throw projectNotFound(jurisdiction, id)
  const found = years!.results as Record<string, unknown>[]
  return {
    project_years: found.slice(0, input.page_size).map((y) => toProjectYear(toRow(Y.columns, y))),
    next_page_token: found.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export async function searchProjectYears(ctx: Ctx, input: SearchQuery, parent: readonly [string, string]) {
  const { years, next_page_token } = await searchYears(ctx, input, parent)
  return { project_years: years.map(toProjectYear), next_page_token }
}
