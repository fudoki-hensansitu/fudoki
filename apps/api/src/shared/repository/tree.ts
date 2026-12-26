import { ANY_ID, notFound, Breakdown, toLocation, type FiscalOrigin, type Location, type LocationRow } from '../domain'
import { DETAIL_LEAF, ORIGIN_TABLE, PATH_COLUMNS, pathExprs, ROOT_COLUMNS, searchView, toRow, type ColumnSpec, type FiscalTable, type Row } from './columns'
import type { Ctx, ParentCheck } from './db'
import { decodeToken, nextToken } from './paging'
import { searchOrdered, WALKS } from './ordered'
import { originsOf, readPage, searchPage, startsFromSubject, withExtra, type Condition, type SearchQuery } from './search'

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
  subjects: FiscalTable
  details: FiscalTable
  location: string
  subjectOrder: string
  detailOrder: string
  detailsInOrder?: FiscalTable
  detailsBySubject?: FiscalTable
}

interface Lines {
  columns: readonly string[]
  exprs?: Record<string, string>
  specs?: Record<string, ColumnSpec>
}

const numbered = (...columns: string[]) => columns.flatMap((c) => [`CAST("${c}" AS INTEGER)`, `"${c}"`]).join(', ')
const TABLE_KINDS = { expenditure: ['subjects', 'details'], revenue: ['revenue_subjects', 'revenue_details'] } as const

export function lineTree(kind: keyof typeof TABLE_KINDS, def: { what: string; location: string; subjects: Lines; details: Lines; detailOrder: readonly string[]; detailsInOrder?: boolean }): Tree {
  const id = `${kind}_id`
  const rootAndPath = (subject: 'x' | 's') => `JOIN ${kind} e ON e."${id}" = x."${id}" ${path(subject)}`
  const path = (subject: 'x' | 's') =>
    `LEFT JOIN ${kind}_subject p ON p."subject_id" = ${subject}."parent_subject_id" LEFT JOIN ${kind}_subject g ON g."subject_id" = p."parent_subject_id"`
  const isLeaf = (table: string, parent: string, key: string) => `NOT EXISTS (SELECT 1 FROM ${table} c WHERE c."${parent}" = x."${key}")`
  const [subjects, details] = TABLE_KINDS[kind]
  const detailsFrom = (from: string) => ({
    ...searchView(
      details,
      `${kind}_detail`,
      ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', id, ...ROOT_COLUMNS, ...PATH_COLUMNS, ...def.details.columns, 'origin_id'],
      { ...pathExprs('s'), is_leaf: isLeaf(`${kind}_detail`, 'parent_detail_id', 'detail_id'), ...def.details.exprs },
      from,
      { is_leaf: DETAIL_LEAF, ...def.details.specs },
      kind
    ),
    ...(def.detailsInOrder ? { sortColumns: ['amount_yen'] } : {}),
  })
  return {
    what: def.what,
    root: { table: kind, id, originLink: `${kind}_origin_link` },
    subjects: searchView(
      subjects,
      `${kind}_subject`,
      ['subject_id', 'node_key', 'parent_subject_id', id, ...ROOT_COLUMNS, 'level', 'code', 'display_name', ...PATH_COLUMNS, 'amount_yen', 'is_leaf', ...def.subjects.columns, 'origin_id'],
      { ...pathExprs('x'), is_leaf: isLeaf(`${kind}_subject`, 'parent_subject_id', 'subject_id'), ...def.subjects.exprs },
      `${kind}_subject x ${rootAndPath('x')}`,
      def.subjects.specs ?? {},
      kind
    ),
    details: detailsFrom(`${kind}_detail x JOIN ${kind}_subject s ON s."subject_id" = x."subject_id" ${rootAndPath('s')}`),
    ...(def.detailsInOrder
      ? {
          detailsInOrder: detailsFrom(`${kind}_detail x CROSS JOIN ${kind} e ON e."${id}" = x."${id}" CROSS JOIN ${kind}_subject s ON s."subject_id" = x."subject_id" ${path('s')}`),
          detailsBySubject: detailsFrom(`${kind} e CROSS JOIN ${kind}_subject s ON s."${id}" = e."${id}" ${path('s')} CROSS JOIN ${kind}_detail x ON x."subject_id" = s."subject_id"`),
        }
      : {}),
    location: def.location,
    subjectOrder: `${numbered('kan_code', 'kou_code', 'moku_code')}, "subject_id"`,
    detailOrder: `${def.detailOrder.map((c) => `"${c}"`).join(', ')}, ${numbered('code')}, "detail_id"`,
  }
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

const ORIGIN_COLUMNS = ['origin_id', 'title', 'url', 'url_unavailable_since', 'format', 'sha256'] as const
const originColumns = (alias: string) => ORIGIN_COLUMNS.map((c) => `${alias}."${c}"`).join(', ')

const rootName = (table: string, jurisdiction: string, id: string) => `jurisdictions/${jurisdiction}/${table}s/${id}`

async function childPage(ctx: Ctx, parent: { table: string; key: string; id: string; jurisdiction: string; what: string }, t: FiscalTable, where: Condition, order: string, input: { page_size: number; page_token?: string }, fp: unknown[]) {
  const offset = await decodeToken(input.page_token, fp)
  const [found, page] = await ctx.db.batch([
    ctx.db.prepare(`SELECT 1 AS "found" FROM ${parent.table} WHERE "${parent.key}" = ? AND "jurisdiction_code" = ? LIMIT 1`).bind(parent.id, parent.jurisdiction),
    ctx.db.prepare(`SELECT ${t.selectList} FROM ${t.table} WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...where.params, input.page_size + 1, offset),
  ])
  if (found!.results.length === 0) throw notFound(parent.what, rootName(parent.table, parent.jurisdiction, parent.id))
  const results = page!.results as Record<string, unknown>[]
  return {
    rows: results.slice(0, input.page_size).map((r) => toLocated(t, r)),
    next_page_token: results.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null,
  }
}

export interface RootQuery {
  jurisdiction_code: string
  fiscal_year?: number
  document_kind?: string
  account_name?: string
  page_size: number
  page_token?: string
}

const ROOT_FILTERS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name'] as const
const ROOT_SELECT = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', 'total_yen']

export type RootRow = Record<string, string | number> & { origins: FiscalOrigin[] }

async function rootsWhere(ctx: Ctx, tree: Tree, where: string, params: (string | number)[], limit: number, offset: number, parent?: ParentCheck): Promise<RootRow[]> {
  const { table, id, originLink } = tree.root
  const ordered = (columns: string) =>
    `SELECT ${columns} FROM ${table} e WHERE ${where} ` +
    `ORDER BY e."jurisdiction_code", e."fiscal_year", e."document_kind", e."account_kind" <> '一般会計', e."account_name", e."${id}" LIMIT ? OFFSET ?`
  const all = [...params, limit, offset]
  const [roots, origins, found] = await ctx.db.batch([
    ctx.db.prepare(ordered([id, ...ROOT_SELECT].map((c) => `e."${c}"`).join(', '))).bind(...all),
    ctx.db
      .prepare(
        `SELECT k."${id}" AS "root_id", ${originColumns('o')} FROM (${ordered(`e."${id}"`)}) p JOIN ${originLink} k ON k."${id}" = p."${id}" ` +
          `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = k."origin_id" ORDER BY k."${id}", o."origin_id"`
      )
      .bind(...all),
    ...(parent ? [parent.found] : []),
  ])
  if (parent && found!.results.length === 0) throw parent.notFound()
  const byRoot = new Map<string, FiscalOrigin[]>()
  for (const { root_id, ...o } of origins!.results as (FiscalOrigin & { root_id: string })[]) (byRoot.get(root_id) ?? byRoot.set(root_id, []).get(root_id)!).push(o)
  return (roots!.results as Record<string, string | number>[]).map((r) => ({ ...r, origins: byRoot.get(String(r[id])) ?? [] }) as RootRow)
}

export async function listRoots(ctx: Ctx, tree: Tree, input: RootQuery, parent: ParentCheck | null) {
  const filters = ROOT_FILTERS.filter((k) => input[k] !== undefined && input[k] !== ANY_ID)
  const fp = [`list_${tree.root.table}s`, input.jurisdiction_code, ...filters.map((k) => [k, input[k]])]
  const offset = await decodeToken(input.page_token, fp)
  const rows = await rootsWhere(ctx, tree, filters.length ? filters.map((k) => `e."${k}" = ?`).join(' AND ') : '1 = 1', filters.map((k) => input[k]!), input.page_size + 1, offset, parent ?? undefined)
  return { rows: rows.slice(0, input.page_size), next_page_token: rows.length > input.page_size ? await nextToken(offset + input.page_size, fp) : null }
}

export async function getRoot(ctx: Ctx, tree: Tree, jurisdiction: string, id: string) {
  const [row] = await rootsWhere(ctx, tree, `e."${tree.root.id}" = ? AND e."jurisdiction_code" = ?`, [id, jurisdiction], 1, 0)
  if (!row) throw notFound(tree.what, rootName(tree.root.table, jurisdiction, id))
  return row
}

export interface LineFilter {
  [column: string]: string | number | undefined
}

const filterOf = (base: Condition, filter: LineFilter): Condition => {
  const keys = Object.keys(filter).filter((k) => filter[k] !== undefined)
  return { sql: [base.sql, ...keys.map((k) => `"${k}" = ?`)].join(' AND '), params: [...base.params, ...keys.map((k) => filter[k]!)] }
}

export function listSubjects(ctx: Ctx, tree: Tree, jurisdiction: string, rootId: string, filter: LineFilter, input: { page_size: number; page_token?: string }) {
  const t = located(tree.subjects, tree.location)
  const parent = { table: tree.root.table, key: tree.root.id, id: rootId, jurisdiction, what: tree.what }
  return childPage(ctx, parent, t, filterOf({ sql: `"${tree.root.id}" = ?`, params: [rootId] }, filter), tree.subjectOrder, input, [`list_${tree.root.table}_subjects`, jurisdiction, rootId, filter])
}

export function listDetails(ctx: Ctx, tree: Tree, jurisdiction: string, rootId: string, filter: LineFilter, input: { page_size: number; page_token?: string }) {
  const t = located(tree.details, tree.location)
  const parent = { table: tree.root.table, key: tree.root.id, id: rootId, jurisdiction, what: tree.what }
  return childPage(ctx, parent, t, filterOf({ sql: `"${tree.root.id}" = ?`, params: [rootId] }, filter), tree.detailOrder, input, [`list_${tree.root.table}_details`, jurisdiction, rootId, filter])
}

async function one(ctx: Ctx, tree: Tree, t: FiscalTable, ids: readonly [string, string, string], what: string, collection: 'subjects' | 'details') {
  const l = located(t, tree.location)
  const [jurisdiction, rootId, id] = ids
  const raw = await ctx.db
    .prepare(`SELECT ${l.selectList} FROM ${l.table} WHERE "${t.primaryKey}" = ? AND "${tree.root.id}" = ? AND "jurisdiction_code" = ?`)
    .bind(id, rootId, jurisdiction)
    .first<Record<string, unknown>>()
  if (!raw) throw notFound(what, `${rootName(tree.root.table, jurisdiction, rootId)}/${collection}/${id}`)
  return toLocated(l, raw)
}

export const getSubject = (ctx: Ctx, tree: Tree, ids: readonly [string, string, string]) => one(ctx, tree, tree.subjects, ids, '科目', 'subjects')
export const getDetail = (ctx: Ctx, tree: Tree, ids: readonly [string, string, string]) => one(ctx, tree, tree.details, ids, '内訳', 'details')

export const parentCondition = (columns: readonly (readonly [string, string])[]): Condition | undefined => {
  const bound = columns.filter(([, v]) => v !== ANY_ID)
  return bound.length ? { sql: bound.map(([c]) => `"${c}" = ?`).join(' AND '), params: bound.map(([, v]) => v) } : undefined
}

const LINE_ORIGIN = { table: ORIGIN_TABLE, columns: ORIGIN_COLUMNS }
const LINE_KEY_COLUMNS = ['expenditure_id', 'subject_id', 'detail_id', 'parent_detail_id']
const DETAIL_KEY_COLUMNS = ['jurisdiction_code', ...LINE_KEY_COLUMNS]
const DETAIL_INDEXED_COLUMNS = [...ROOT_COLUMNS, 'expenditure_id', 'breakdown', 'display_name', 'amount_yen']

export const DETAIL_WALKS = {
  indexed: WALKS,
  scanned: { id: { minRows: 40000, rowsPerResult: 40 }, amount: { minRows: 100000, rowsPerResult: 100 } },
}

export async function searchLines(ctx: Ctx, tree: Tree, kind: 'subjects' | 'details', input: SearchQuery, parent: readonly [string, string], walks = DETAIL_WALKS) {
  const view = located(tree[kind], tree.location)
  const extra = parentCondition([['jurisdiction_code', parent[0]], [tree.root.id, parent[1]]])
  const page = kind === 'details' && tree.detailsInOrder ? await searchDetailsInOrder(ctx, tree, tree.detailsInOrder, view, input, parent, extra, walks) : await searchPage(tree[kind], LINE_ORIGIN, ctx, input, { extra, view })
  return { rows: page.rows.map((r) => toLocated(view, r)), next_page_token: page.next_page_token, origins: page.origins as unknown as FiscalOrigin[] }
}

async function searchDetailsInOrder(ctx: Ctx, tree: Tree, table: FiscalTable, view: FiscalTable, input: SearchQuery, parent: readonly [string, string], extra: Condition | undefined, walks: typeof DETAIL_WALKS) {
  const narrowed = extra !== undefined || DETAIL_KEY_COLUMNS.some((c) => input.where?.[c]?.eq !== undefined)
  const indexed = Object.entries(input.where ?? {}).every(([c, v]) => v === undefined || DETAIL_INDEXED_COLUMNS.includes(c))
  const bySubject = startsFromSubject(input) && parent[1] === ANY_ID && !LINE_KEY_COLUMNS.some((c) => input.where?.[c]?.eq !== undefined)
  const bySetsu = input.where?.setsu?.eq !== undefined
  const breakdowns = bySetsu ? ['setsu'] : (input.where?.breakdown?.eq as string[] | undefined)
  const lines = breakdowns && `"breakdown" IN (${Breakdown.options.filter((b) => breakdowns.includes(b)).map((b) => `'${b}'`).join(', ')})`
  const { rows, next_page_token } = await searchOrdered(
    input,
    {
      name: `search_${tree.root.table}_details`,
      parent,
      extra: bySetsu ? withExtra({ sql: lines!, params: [] }, extra) : extra,
      all: bySubject ? tree.detailsBySubject! : tree.details,
      byId: { rows: `${tree.root.table}_detail`, table },
      byAmount: { amount_yen: { expenditure: tree.root.id, table, rows: `${tree.root.table}_detail`, lines } },
      walks: narrowed ? null : indexed || bySubject ? walks.indexed : walks.scanned,
    },
    (keys) => readPage(ctx, view, LINE_ORIGIN, keys)
  )
  return { rows, next_page_token, origins: originsOf(LINE_ORIGIN, rows) }
}
