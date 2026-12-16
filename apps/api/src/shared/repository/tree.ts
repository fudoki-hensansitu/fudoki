import { ApiError, toLocation, type FiscalOrigin, type Location, type LocationRow } from '../domain'
import { ORIGIN_TABLE, selectList, toRow, type FiscalTable, type Row } from './columns'
import type { Ctx } from './db'
import { decodeToken, nextToken } from './paging'
import { searchRows, type Condition, type SearchQuery } from './search'

const LOCATION_COLUMNS = [
  'format',
  'source_page',
  'source_x0',
  'source_y0',
  'source_x1',
  'source_y1',
  'amount_source_page',
  'amount_source_x0',
  'amount_source_y0',
  'amount_source_x1',
  'amount_source_y1',
  'source_line',
  'amount_source_line',
] as const

export interface Tree {
  what: string
  root: { table: string; id: string; originLink: string }
  subjectTable: string
  subjects: FiscalTable
  details: FiscalTable
  location: string
  subjectOrder: string
  detailOrder: string
}

export const omitColumns = (t: FiscalTable, names: string[]): FiscalTable => {
  const columns = t.columns.filter((c) => !names.includes(c.name))
  return { ...t, columns, types: new Map(columns.map((c) => [c.name, c.type])), selectList: selectList(columns) }
}

const located = (t: FiscalTable, location: string): FiscalTable => ({
  ...t,
  table:
    `(SELECT ${t.columns.map((c) => `v."${c.name}"`).join(', ')}, ${LOCATION_COLUMNS.map((c) => `l."${c}" AS "loc_${c}"`).join(', ')} ` +
    `FROM ${t.table} v JOIN ${location} l ON l."line_id" = v."${t.primaryKey}")`,
  selectList: `${t.selectList}, ${LOCATION_COLUMNS.map((c) => `"loc_${c}"`).join(', ')}`,
})

export type LocatedRow = Record<string, unknown> & { location: Location }

const toLocated = (t: FiscalTable, raw: Record<string, unknown>): LocatedRow => ({
  ...(toRow(t.columns, raw) as Row),
  location: toLocation(Object.fromEntries(LOCATION_COLUMNS.map((c) => [c, raw[`loc_${c}`] ?? null])) as LocationRow),
})

const ORIGIN_COLUMNS = ['origin_id', 'title', 'url', 'format', 'sha256'] as const
const originColumns = (alias: string) => ORIGIN_COLUMNS.map((c) => `${alias}."${c}"`).join(', ')

async function childPage(ctx: Ctx, parent: { table: string; key: string; id: string; what: string }, t: FiscalTable, where: Condition, order: string, input: { page_size: number; page_token?: string }, fp: unknown[]) {
  const offset = await decodeToken(input.page_token, fp)
  const [found, page] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 AS "found" FROM ${parent.table} WHERE "${parent.key}" = ? LIMIT 1`).bind(parent.id),
    ctx.db.prepare(`SELECT ${t.selectList} FROM ${t.table} WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...where.params, input.page_size + 1, offset),
  ])
  if (found!.results.length === 0) throw new ApiError(404, 'NOT_FOUND', `${parent.what}が見つかりません: ${parent.id}`)
  const results = page!.results as Record<string, unknown>[]
  return {
    rows: results.slice(0, input.page_size).map((r) => toLocated(t, r)),
    next_page_token: results.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export interface RootQuery {
  jurisdiction_code?: string
  fiscal_year?: number
  document_kind?: string
  account_name?: string
  page_size: number
  page_token?: string
}

const ROOT_FILTERS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name'] as const
const ROOT_SELECT = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', 'total_yen']

export type RootRow = Record<string, string | number> & { origins: FiscalOrigin[] }

async function rootsWhere(ctx: Ctx, tree: Tree, where: string, params: (string | number)[], limit: number, offset: number): Promise<RootRow[]> {
  const { table, id, originLink } = tree.root
  const ordered = (columns: string) =>
    `SELECT ${columns} FROM ${table} e WHERE ${where} ` +
    `ORDER BY e."jurisdiction_code", e."fiscal_year", e."document_kind", e."account_kind" <> '一般会計', e."account_name", e."${id}" LIMIT ? OFFSET ?`
  const all = [...params, limit, offset]
  const [roots, origins] = await ctx.db.batch([
    ctx.db.prepare(ordered([id, ...ROOT_SELECT].map((c) => `e."${c}"`).join(', '))).bind(...all),
    ctx.db
      .prepare(
        `SELECT k."${id}" AS "root_id", ${originColumns('o')} FROM (${ordered(`e."${id}"`)}) p JOIN ${originLink} k ON k."${id}" = p."${id}" ` +
          `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = k."origin_id" ORDER BY k."${id}", o."origin_id"`
      )
      .bind(...all),
  ])
  const byRoot = new Map<string, FiscalOrigin[]>()
  for (const { root_id, ...o } of origins!.results as (FiscalOrigin & { root_id: string })[]) (byRoot.get(root_id) ?? byRoot.set(root_id, []).get(root_id)!).push(o)
  return (roots!.results as Record<string, string | number>[]).map((r) => ({ ...r, origins: byRoot.get(String(r[id])) ?? [] }) as RootRow)
}

export async function listRoots(ctx: Ctx, tree: Tree, input: RootQuery) {
  const filters = ROOT_FILTERS.filter((k) => input[k] !== undefined)
  const fp = [`list_${tree.root.table}s`, ...filters.map((k) => [k, input[k]])]
  const offset = await decodeToken(input.page_token, fp)
  const rows = await rootsWhere(ctx, tree, filters.length ? filters.map((k) => `e."${k}" = ?`).join(' AND ') : '1 = 1', filters.map((k) => input[k]!), input.page_size + 1, offset)
  return { rows: rows.slice(0, input.page_size), next_page_token: rows.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null }
}

export async function getRoot(ctx: Ctx, tree: Tree, id: string) {
  const [row] = await rootsWhere(ctx, tree, `e."${tree.root.id}" = ?`, [id], 1, 0)
  if (!row) throw new ApiError(404, 'NOT_FOUND', `${tree.what}が見つかりません: ${id}`)
  return row
}

export interface LineFilter {
  [column: string]: string | number | undefined
}

const filterOf = (base: Condition, filter: LineFilter): Condition => {
  const keys = Object.keys(filter).filter((k) => filter[k] !== undefined)
  return { sql: [base.sql, ...keys.map((k) => `"${k}" = ?`)].join(' AND '), params: [...base.params, ...keys.map((k) => filter[k]!)] }
}

export function listSubjects(ctx: Ctx, tree: Tree, rootId: string, filter: LineFilter, input: { page_size: number; page_token?: string }) {
  const t = located(tree.subjects, tree.location)
  const parent = { table: tree.root.table, key: tree.root.id, id: rootId, what: tree.what }
  return childPage(ctx, parent, t, filterOf({ sql: `"${tree.root.id}" = ?`, params: [rootId] }, filter), tree.subjectOrder, input, [`list_${tree.root.table}_subjects`, rootId, filter])
}

export function listDetails(ctx: Ctx, tree: Tree, subjectId: string, filter: LineFilter, input: { page_size: number; page_token?: string }) {
  const t = located(tree.details, tree.location)
  const parent = { table: tree.subjectTable, key: 'subject_id', id: subjectId, what: '科目' }
  return childPage(ctx, parent, t, filterOf({ sql: '"subject_id" = ?', params: [subjectId] }, filter), tree.detailOrder, input, [`list_${tree.root.table}_details`, subjectId, filter])
}

async function one(ctx: Ctx, t: FiscalTable, location: string, id: string, what: string) {
  const l = located(t, location)
  const raw = await ctx.db.prepare(`SELECT ${l.selectList} FROM ${l.table} WHERE "${t.primaryKey}" = ?`).bind(id).first<Record<string, unknown>>()
  if (!raw) throw new ApiError(404, 'NOT_FOUND', `${what}が見つかりません: ${id}`)
  return toLocated(l, raw)
}

export const getSubject = (ctx: Ctx, tree: Tree, id: string) => one(ctx, tree.subjects, tree.location, id, '科目')
export const getDetail = (ctx: Ctx, tree: Tree, id: string) => one(ctx, tree.details, tree.location, id, '内訳')

export async function searchLines(ctx: Ctx, tree: Tree, kind: 'subjects' | 'details', input: SearchQuery) {
  const t = located(tree[kind], tree.location)
  const result = await searchRows(t, { table: ORIGIN_TABLE, selectList: originColumns(ORIGIN_TABLE) }, ctx, input, { raw: true })
  return { rows: (result.rows as Record<string, unknown>[]).map((r) => toLocated(t, r)), next_page_token: result.next_page_token, origins: result.origins as FiscalOrigin[] }
}
