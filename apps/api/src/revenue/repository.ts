import { z } from 'zod'
import { AMOUNT_PHASES, ApiError, DEFAULT_PAGE_SIZE, SUBJECT_LEVELS } from '../shared/domain'
import { AMOUNT_PHASE, DETAIL_LEAF, described, ORIGIN_SELECT_LIST, ORIGIN_TABLE, pathExprs, ROOT_COLUMNS, searchView, selectListOf, SYNCED_TABLES, toRow, type ColumnSpec } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import type { OriginRow as FiscalOriginRow } from '../shared/repository/origin'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { RevenueCategory, type Revenue } from './domain'

const REVENUE_LEAF: ColumnSpec = {
  name: 'is_leaf',
  type: 'boolean',
  nullable: false,
  description: '科目の子を持たないか（目と、目の無い項・款）。同じ資料の is_leaf の行の和が歳入の総額。',
}
const REVENUE_CATEGORY: ColumnSpec = {
  ...SYNCED_TABLES['fiscal_revenue_category']!.columns.find((c) => c.name === 'category')!,
  nullable: true,
  description:
    '所属する款の歳入の区分（風土記の判断。款の名前で fiscal_revenue_category を引く）。local_tax まちの税・general_grant 国・都道府県から配られるお金・specific_grant 国・都道府県の支出金・borrowing 借入れ・other その他。辞書に無い款（一般会計以外・都道府県など）は NULL。',
}
const revenuePath = pathExprs('x')

const isMunicipalGeneralAccount = (root: 'e' | 'r') =>
  `${root}."account_kind" = '一般会計' AND substr(${root}."jurisdiction_code", 3, 3) <> '000'`

export const REVENUE_SUBJECT_TABLE = searchView(
  'revenue_subjects',
  'revenue_subject',
  ['subject_id', 'node_key', 'parent_subject_id', 'revenue_id', ...ROOT_COLUMNS.slice(0, 4), 'amount_phase', ...ROOT_COLUMNS.slice(4), 'level', 'code', 'name',
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name', 'amount_yen', 'is_leaf', 'category', 'origin_id'],
  {
    ...revenuePath,
    amount_phase: AMOUNT_PHASE,
    is_leaf: `NOT EXISTS (SELECT 1 FROM revenue_subject c WHERE c."parent_subject_id" = x."subject_id")`,
    category: `(SELECT k."category" FROM fiscal_revenue_category k WHERE k."kan_name" = ${revenuePath.kan_name} ` +
      `AND ${isMunicipalGeneralAccount('e')})`,
  },
  `revenue_subject x JOIN revenue e ON e."revenue_id" = x."revenue_id" ` +
    `LEFT JOIN revenue_subject p ON p."subject_id" = x."parent_subject_id" LEFT JOIN revenue_subject g ON g."subject_id" = p."parent_subject_id"`,
  { is_leaf: REVENUE_LEAF, category: REVENUE_CATEGORY },
  'revenue'
)
export const REVENUE_DETAIL_TABLE = searchView(
  'revenue_details',
  'revenue_detail',
  ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'revenue_id', ...ROOT_COLUMNS.slice(0, 4), 'amount_phase', ...ROOT_COLUMNS.slice(4),
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name',
    'source_heading', 'node_kind', 'depth', 'code', 'name', 'amount_yen', 'is_leaf', 'origin_id'],
  {
    ...pathExprs('s'),
    amount_phase: AMOUNT_PHASE,
    is_leaf: `NOT EXISTS (SELECT 1 FROM revenue_detail c WHERE c."parent_detail_id" = x."detail_id")`,
  },
  `revenue_detail x JOIN revenue_subject s ON s."subject_id" = x."subject_id" JOIN revenue e ON e."revenue_id" = x."revenue_id" ` +
    `LEFT JOIN revenue_subject p ON p."subject_id" = s."parent_subject_id" LEFT JOIN revenue_subject g ON g."subject_id" = p."parent_subject_id"`,
  { is_leaf: DETAIL_LEAF },
  'revenue'
)
export const REVENUE_LOCATION_TABLE = 'revenue_location'
export const REVENUE_LOCATION_SELECT_LIST = selectListOf(REVENUE_LOCATION_TABLE)

export const revenueSubjectShape = described(REVENUE_SUBJECT_TABLE.columns, {
  subject_id: z.string(),
  node_key: z.string(),
  parent_subject_id: z.string().nullable(),
  revenue_id: z.string(),
  jurisdiction_code: z.string(),
  fiscal_year: z.int(),
  document_kind: z.enum(['settlement', 'initial']),
  amendment_number: z.int().nullable(),
  amount_phase: z.enum(AMOUNT_PHASES),
  account_name: z.string(),
  account_kind: z.string(),
  level: z.enum(SUBJECT_LEVELS),
  code: z.string().nullable(),
  name: z.string(),
  kan_code: z.string(),
  kan_name: z.string(),
  kou_code: z.string().nullable(),
  kou_name: z.string().nullable(),
  moku_code: z.string().nullable(),
  moku_name: z.string().nullable(),
  amount_yen: z.int(),
  is_leaf: z.boolean(),
  category: RevenueCategory.nullable(),
  origin_id: z.string(),
})
export const RevenueSubjectRow = z.strictObject(revenueSubjectShape).meta({ id: 'RevenueSubjectRow', description: '歳入の科目（款・項・目）。' })

export const revenueDetailShape = described(REVENUE_DETAIL_TABLE.columns, {
  detail_id: z.string(),
  node_key: z.string(),
  parent_detail_id: z.string().nullable(),
  subject_id: z.string(),
  revenue_id: z.string(),
  jurisdiction_code: z.string(),
  fiscal_year: z.int(),
  document_kind: z.enum(['settlement', 'initial']),
  amendment_number: z.int().nullable(),
  amount_phase: z.enum(AMOUNT_PHASES),
  account_name: z.string(),
  account_kind: z.string(),
  kan_code: z.string(),
  kan_name: z.string(),
  kou_code: z.string().nullable(),
  kou_name: z.string().nullable(),
  moku_code: z.string().nullable(),
  moku_name: z.string().nullable(),
  source_heading: z.string(),
  node_kind: z.string(),
  depth: z.int(),
  code: z.string().nullable(),
  name: z.string(),
  amount_yen: z.int().nullable(),
  is_leaf: z.boolean(),
  origin_id: z.string(),
})
export const RevenueDetailRow = z.strictObject(revenueDetailShape).meta({ id: 'RevenueDetailRow', description: '歳入の内訳（科目の下の節と、その下の印字）。' })

export const RevenueLocationRow = z
  .strictObject(
    described('revenue_location', {
      line_id: z.string(),
      origin_id: z.string(),
      source_page: z.int().nullable(),
      source_x0: z.number().nullable(),
      source_y0: z.number().nullable(),
      source_x1: z.number().nullable(),
      source_y1: z.number().nullable(),
      amount_source_page: z.int().nullable(),
      amount_source_x0: z.number().nullable(),
      amount_source_y0: z.number().nullable(),
      amount_source_x1: z.number().nullable(),
      amount_source_y1: z.number().nullable(),
    })
  )
  .meta({ id: 'RevenueLocationRow', description: '歳入の科目が印字された出典の位置（頁と枠）。line_id は subject_id。' })

export type RevenueSubjectRow = z.infer<typeof RevenueSubjectRow>
export type RevenueDetailRow = z.infer<typeof RevenueDetailRow>
export type RevenueLocationRow = z.infer<typeof RevenueLocationRow>

export interface RevenueListQuery {
  jurisdiction_code?: string
  fiscal_year?: number
  document_kind?: string
  account_name?: string
  page_size: number
  page_token?: string
}

type SearchResult<K extends string, R> = { [k in K]: R[] } & { next_page_token: string | null; origins: FiscalOriginRow[] }
type RevenueLine = ({ kind: 'subject' } & RevenueSubjectRow) | ({ kind: 'detail' } & RevenueDetailRow)
type LineResult = { line: RevenueLine; child_subjects: RevenueSubjectRow[]; details: RevenueDetailRow[]; next_page_token: string | null; locations: RevenueLocationRow[]; origins: FiscalOriginRow[] }

const REVENUE_ROOT_COLUMNS = ['revenue_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind', 'total_yen']

type Root = Omit<Revenue, 'kan' | 'origins'>
type Kan = Revenue['kan'][number] & { revenue_id: string }
type OriginRow = Revenue['origins'][number] & { revenue_id: string } & Record<string, unknown>

const LIST_FILTERS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name'] as const

export async function listRevenues(ctx: Ctx, input: RevenueListQuery): Promise<{ revenues: Revenue[]; next_page_token: string | null }> {
  const { db } = ctx
  const filters = LIST_FILTERS.filter((k) => input[k] !== undefined)
  const where = filters.length ? filters.map((k) => `r."${k}" = ?`).join(' AND ') : '1 = 1'
  const fp = ['revenues', ...filters.map((k) => [k, input[k]])]
  const offset = await decodeToken(input.page_token, fp)
  const ordered = (columns: string) =>
    `SELECT ${columns} FROM revenue r WHERE ${where} ` +
    `ORDER BY r."jurisdiction_code", r."fiscal_year", r."document_kind", r."amendment_number", r."account_kind" <> '一般会計', r."account_name", r."revenue_id" LIMIT ? OFFSET ?`
  const page = ordered('r."revenue_id"')
  const params = [...filters.map((k) => input[k]!), input.page_size + 1, offset]
  const originColumns = ORIGIN_SELECT_LIST.split(', ').map((c) => `o.${c}`).join(', ')
  const [roots, kan, origins] = await db.batch([
    db.prepare(ordered(REVENUE_ROOT_COLUMNS.map((c) => `r."${c}"`).join(', '))).bind(...params),
    db.prepare(
      `SELECT s."revenue_id", s."subject_id", s."code", s."name", s."amount_yen", c."category", l."source_page" AS "page", l."origin_id" ` +
        `FROM (${page}) p JOIN revenue_subject s ON s."revenue_id" = p."revenue_id" JOIN revenue r ON r."revenue_id" = s."revenue_id" ` +
        `LEFT JOIN fiscal_revenue_category c ON c."kan_name" = s."name" AND ${isMunicipalGeneralAccount('r')} ` +
        `LEFT JOIN revenue_location l ON l."line_id" = s."subject_id" ` +
        `WHERE s."level" = 'kan' ORDER BY s."revenue_id", CAST(s."code" AS INTEGER), s."code", s."subject_id"`
    ).bind(...params),
    db.prepare(
      `SELECT k."revenue_id", ${originColumns} FROM (${page}) p JOIN revenue_origin_link k ON k."revenue_id" = p."revenue_id" ` +
        `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = k."origin_id" ORDER BY k."revenue_id", o."origin_id"`
    ).bind(...params),
  ])
  const kanOf = new Map<string, Kan[]>()
  for (const k of kan!.results as Kan[]) (kanOf.get(k.revenue_id) ?? kanOf.set(k.revenue_id, []).get(k.revenue_id)!).push(k)
  const originsOf = new Map<string, OriginRow[]>()
  for (const o of origins!.results as OriginRow[]) (originsOf.get(o.revenue_id) ?? originsOf.set(o.revenue_id, []).get(o.revenue_id)!).push(o)
  const all = roots!.results as Root[]
  const more = all.length > input.page_size
  return {
    revenues: all.slice(0, input.page_size).map((root) => ({
      ...root,
      kan: (kanOf.get(root.revenue_id) ?? []).map(({ revenue_id: _, ...k }) => k),
      origins: (originsOf.get(root.revenue_id) ?? []).map(({ origin_id, title, url, sha256, format }) => ({ origin_id, title, url, sha256, format })),
    })),
    next_page_token: more ? await nextToken(offset + input.page_size, fp) : null,
  }
}

const REVENUE_ORIGIN = { table: ORIGIN_TABLE, selectList: ORIGIN_SELECT_LIST }

export async function searchRevenueSubjects(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'subjects', RevenueSubjectRow>> {
  const { rows, ...rest } = await searchRows(REVENUE_SUBJECT_TABLE, REVENUE_ORIGIN, ctx, input)
  return { subjects: rows, ...rest } as SearchResult<'subjects', RevenueSubjectRow>
}

export async function searchRevenueDetails(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'details', RevenueDetailRow>> {
  const { rows, ...rest } = await searchRows(REVENUE_DETAIL_TABLE, REVENUE_ORIGIN, ctx, input)
  return { details: rows, ...rest } as SearchResult<'details', RevenueDetailRow>
}

const MAX_CHILD_SUBJECTS = 1000

export async function getRevenueLine(ctx: Ctx, input: { line_id: string; page_size?: number; page_token?: string }): Promise<LineResult> {
  const { db } = ctx
  const id = input.line_id
  const limit = input.page_size ?? DEFAULT_PAGE_SIZE
  const fp = ['get_revenue_line', id]
  const offset = await decodeToken(input.page_token, fp)
  const s = REVENUE_SUBJECT_TABLE
  const d = REVENUE_DETAIL_TABLE
  const childDetailsWhere = `("parent_detail_id" = ? OR ("subject_id" = ? AND "depth" = 1))`
  const detailOrder = `CAST("code" AS INTEGER), "code", "detail_id"`
  const childDetailIds = `SELECT "detail_id" FROM revenue_detail WHERE ${childDetailsWhere} ORDER BY ${detailOrder} LIMIT ? OFFSET ?`
  const childSubjectIds = `SELECT "subject_id" FROM revenue_subject WHERE "parent_subject_id" = ? ORDER BY CAST("code" AS INTEGER), "code", "subject_id" LIMIT ?`
  const ids = `SELECT ? UNION ALL SELECT * FROM (${childSubjectIds}) UNION ALL SELECT * FROM (${childDetailIds})`
  const idParams = [id, id, MAX_CHILD_SUBJECTS, id, id, limit, offset]
  const [subject, detail, children, childDetails, locations, origins] = await db.batch([
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "subject_id" = ?`).bind(id),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE "detail_id" = ?`).bind(id),
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY CAST("code" AS INTEGER), "code", "subject_id" LIMIT ?`).bind(id, MAX_CHILD_SUBJECTS),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE ${childDetailsWhere} ORDER BY ${detailOrder} LIMIT ? OFFSET ?`).bind(id, id, limit + 1, offset),
    db.prepare(`SELECT ${REVENUE_LOCATION_SELECT_LIST} FROM ${REVENUE_LOCATION_TABLE} WHERE line_id IN (${ids}) ORDER BY line_id`).bind(...idParams),
    db
      .prepare(`SELECT ${ORIGIN_SELECT_LIST} FROM ${ORIGIN_TABLE} WHERE origin_id IN (SELECT origin_id FROM ${REVENUE_LOCATION_TABLE} WHERE line_id IN (${ids})) ORDER BY origin_id`)
      .bind(...idParams),
  ])
  const subjectRow = subject!.results[0]
  const detailRow = detail!.results[0]
  if (!subjectRow && !detailRow) throw new ApiError(404, 'NOT_FOUND', `歳入の行が見つかりません: ${id}`)
  const line = subjectRow ? { kind: 'subject' as const, ...toRow(s.columns, subjectRow) } : { kind: 'detail' as const, ...toRow(d.columns, detailRow!) }
  const more = childDetails!.results.length > limit
  return {
    line,
    child_subjects: children!.results.map((r) => toRow(s.columns, r)),
    details: childDetails!.results.slice(0, limit).map((r) => toRow(d.columns, r)),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
    locations: locations!.results,
    origins: origins!.results,
  } as LineResult
}
