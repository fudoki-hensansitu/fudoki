import { z } from 'zod'
import { AMOUNT_PHASES, ApiError, DEFAULT_PAGE_SIZE, DocumentKind, Yen } from '../shared/domain'
import { AMOUNT_PHASE, DETAIL_LEAF, described, ORIGIN_SELECT_LIST, ORIGIN_TABLE, pathExprs, ROOT_COLUMNS, searchView, selectListOf, toRow, type ColumnSpec, type Row } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import type { OriginRow } from '../shared/repository/origin'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { Breakdown, CofogStatus, type Expenditure, LocationKind, SubjectLevel } from './domain'

const SUBJECT_LEAF: ColumnSpec = {
  name: 'is_leaf',
  type: 'boolean',
  nullable: false,
  description:
    '科目の子を持たないか（目と、目の無い項）。同じ資料の is_leaf の行の和が歳出の総額。例外は神戸市の2025年度一般会計で、170,000円足りない（内訳の表の is_subject_remainder を見る）。',
}
const SUBJECT_REMAINDER: ColumnSpec = {
  name: 'is_subject_remainder',
  type: 'boolean',
  nullable: false,
  description:
    '末端でない科目（目を持つ項など）の直下の枝の根か。子の科目と並んで科目の額の一部を構成する（神戸市の福祉局の冊が目を立てずに印字した項の分）。神戸市の2025年度一般会計は、科目の is_leaf の和にこの行を足しても款の和に 38,000円足りない（冊をまたいで足せない節がノードに無い）。depth = 1 の和の規則の外。',
}

const sourcePage = (id: 'subject_id' | 'detail_id') => `(SELECT l."source_page" FROM expenditure_location l WHERE l."line_id" = x."${id}")`

const rootAndPath = (subject: 'x' | 's') =>
  `JOIN expenditure e ON e."expenditure_id" = x."expenditure_id" ` +
  `LEFT JOIN expenditure_subject p ON p."subject_id" = ${subject}."parent_subject_id" LEFT JOIN expenditure_subject g ON g."subject_id" = p."parent_subject_id"`

export const SUBJECT_TABLE = searchView(
  'subjects',
  'expenditure_subject',
  ['subject_id', 'node_key', 'parent_subject_id', 'expenditure_id', ...ROOT_COLUMNS.slice(0, 4), 'amount_phase', ...ROOT_COLUMNS.slice(4), 'level', 'code', 'name',
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name', 'amount_yen', 'is_leaf',
    'cofog_status', 'cofog_code', 'is_interfund_transfer', 'interfund_transfer_to', 'origin_id', 'source_page'],
  {
    ...pathExprs('x'),
    source_page: sourcePage('subject_id'),
    amount_phase: AMOUNT_PHASE,
    is_leaf: `NOT EXISTS (SELECT 1 FROM expenditure_subject c WHERE c."parent_subject_id" = x."subject_id")`,
  },
  `expenditure_subject x ${rootAndPath('x')}`,
  { is_leaf: SUBJECT_LEAF },
  'expenditure'
)

export const DETAIL_TABLE = searchView(
  'details',
  'expenditure_detail',
  ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'expenditure_id', ...ROOT_COLUMNS.slice(0, 4), 'amount_phase', ...ROOT_COLUMNS.slice(4),
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name',
    'breakdown', 'source_heading', 'node_kind', 'depth', 'code', 'name', 'department', 'amount_yen', 'is_leaf', 'is_subject_remainder',
    'expenditure_setsu_id', 'is_interfund_transfer', 'interfund_transfer_to', 'origin_id', 'source_page'],
  {
    ...pathExprs('s'),
    source_page: sourcePage('detail_id'),
    amount_phase: AMOUNT_PHASE,
    is_leaf: `NOT EXISTS (SELECT 1 FROM expenditure_detail c WHERE c."parent_detail_id" = x."detail_id")`,
    is_subject_remainder: `x."depth" = 1 AND EXISTS (SELECT 1 FROM expenditure_subject c WHERE c."parent_subject_id" = x."subject_id")`,
  },
  `expenditure_detail x JOIN expenditure_subject s ON s."subject_id" = x."subject_id" ${rootAndPath('s')}`,
  { is_leaf: DETAIL_LEAF, is_subject_remainder: SUBJECT_REMAINDER },
  'expenditure'
)

export const LOCATION_TABLE = 'expenditure_location'
export const LOCATION_SELECT_LIST = selectListOf(LOCATION_TABLE)

export const COVERAGE_TABLE = 'expenditure'

const amountPhase = z.enum(AMOUNT_PHASES)
const docKind = z.enum(['settlement', 'initial'])

const lineCommon = {
  expenditure_id: z.string(),
  jurisdiction_code: z.string(),
  fiscal_year: z.int(),
  document_kind: docKind,
  amendment_number: z.int().nullable(),
  amount_phase: amountPhase,
  account_name: z.string(),
  account_kind: z.string(),
  kan_code: z.string(),
  kan_name: z.string(),
  kou_code: z.string().nullable(),
  kou_name: z.string().nullable(),
  moku_code: z.string().nullable(),
  moku_name: z.string().nullable(),
}

export const LocationRow = z
  .strictObject(
    described('expenditure_location', {
      line_id: z.string(),
      origin_id: z.string(),
      kind: LocationKind,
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
      source_line: z.int().nullable(),
      amount_source_line: z.int().nullable(),
    })
  )
  .meta({ id: 'LocationRow', description: '行が印字された出典の位置。line_id は subject_id か detail_id。kind が pdf なら頁と枠、csv なら行番号。' })

export const subjectShape = described(SUBJECT_TABLE.columns, {
  subject_id: z.string(),
  node_key: z.string(),
  parent_subject_id: z.string().nullable(),
  ...lineCommon,
  level: SubjectLevel,
  code: z.string().nullable(),
  name: z.string(),
  amount_yen: z.int(),
  is_leaf: z.boolean(),
  cofog_status: CofogStatus.nullable(),
  cofog_code: z.string().nullable(),
  is_interfund_transfer: z.boolean(),
  interfund_transfer_to: z.string().nullable(),
  origin_id: z.string(),
  source_page: z.int().nullable(),
})
export const SubjectRow = z.strictObject(subjectShape).meta({ id: 'SubjectRow', description: '歳出の科目（款・項・目）。' })

export const detailShape = described(DETAIL_TABLE.columns, {
  detail_id: z.string(),
  node_key: z.string(),
  parent_detail_id: z.string().nullable(),
  subject_id: z.string(),
  ...lineCommon,
  breakdown: Breakdown,
  source_heading: z.string(),
  node_kind: z.string(),
  depth: z.int(),
  code: z.string().nullable(),
  name: z.string(),
  department: z.string().nullable(),
  amount_yen: z.int().nullable(),
  is_leaf: z.boolean(),
  is_subject_remainder: z.boolean(),
  expenditure_setsu_id: z.string().nullable(),
  is_interfund_transfer: z.boolean(),
  interfund_transfer_to: z.string().nullable(),
  origin_id: z.string(),
  source_page: z.int().nullable(),
})
export const DetailRow = z.strictObject(detailShape).meta({ id: 'DetailRow', description: '歳出の内訳（科目の下の事業・節など）。' })

export type SubjectRow = z.infer<typeof SubjectRow>
export type DetailRow = z.infer<typeof DetailRow>
export type LocationRow = z.infer<typeof LocationRow>


type SearchResult<K extends string, R> = { [k in K]: R[] } & { next_page_token: string | null; origins: OriginRow[] }
type Line = ({ kind: 'subject' } & SubjectRow) | ({ kind: 'detail' } & DetailRow)
type LineResult = { line: Line; child_subjects: SubjectRow[]; details: DetailRow[]; next_page_token: string | null; locations: LocationRow[]; origins: OriginRow[] }

const EXPENDITURE_ORIGIN = { table: ORIGIN_TABLE, selectList: ORIGIN_SELECT_LIST }

export async function searchSubjects(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'subjects', SubjectRow>> {
  const { rows, ...rest } = await searchRows(SUBJECT_TABLE, EXPENDITURE_ORIGIN, ctx, input)
  return { subjects: rows, ...rest } as SearchResult<'subjects', SubjectRow>
}

export async function searchDetails(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'details', DetailRow>> {
  const { rows, ...rest } = await searchRows(DETAIL_TABLE, EXPENDITURE_ORIGIN, ctx, input)
  return { details: rows, ...rest } as SearchResult<'details', DetailRow>
}

const locationsOf = (ctx: Ctx, ids: string) =>
  ctx.db.prepare(`SELECT ${LOCATION_SELECT_LIST} FROM ${LOCATION_TABLE} WHERE line_id IN (${ids}) ORDER BY line_id`)
const originsOf = (ctx: Ctx, ids: string) =>
  ctx.db.prepare(
    `SELECT ${ORIGIN_SELECT_LIST} FROM ${ORIGIN_TABLE} WHERE origin_id IN (SELECT origin_id FROM ${LOCATION_TABLE} WHERE line_id IN (${ids})) ORDER BY origin_id`
  )

const MAX_CHILD_SUBJECTS = 1000

export interface LineInput {
  line_id: string
  page_size?: number
  page_token?: string
}

export async function getLine(ctx: Ctx, input: LineInput): Promise<LineResult> {
  const { db } = ctx
  const id = input.line_id
  const limit = input.page_size ?? DEFAULT_PAGE_SIZE
  const fp = ['get_expenditure_line', id]
  const offset = await decodeToken(input.page_token, fp)
  const s = SUBJECT_TABLE
  const d = DETAIL_TABLE
  const childDetailsWhere = `("parent_detail_id" = ? OR ("subject_id" = ? AND "depth" = 1))`
  const childDetailIds = `SELECT "detail_id" FROM ${d.table} WHERE ${childDetailsWhere} ORDER BY "breakdown", "detail_id" LIMIT ? OFFSET ?`
  const childSubjectIds = `SELECT "subject_id" FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY "code", "subject_id" LIMIT ?`
  const ids = `SELECT ? UNION ALL SELECT * FROM (${childSubjectIds}) UNION ALL SELECT * FROM (${childDetailIds})`
  const idParams = [id, id, MAX_CHILD_SUBJECTS, id, id, limit, offset]
  const [subject, detail, childSubjects, childDetails, locations, origins] = await db.batch([
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "subject_id" = ?`).bind(id),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE "detail_id" = ?`).bind(id),
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY "code", "subject_id" LIMIT ?`).bind(id, MAX_CHILD_SUBJECTS),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE ${childDetailsWhere} ORDER BY "breakdown", "detail_id" LIMIT ? OFFSET ?`).bind(id, id, limit + 1, offset),
    locationsOf(ctx, ids).bind(...idParams),
    originsOf(ctx, ids).bind(...idParams),
  ])
  const subjectRow = subject!.results[0]
  const detailRow = detail!.results[0]
  if (!subjectRow && !detailRow) throw new ApiError(404, 'NOT_FOUND', `歳出の行が見つかりません: ${id}`)
  const line = subjectRow ? { kind: 'subject' as const, ...toRow(s.columns, subjectRow) } : { kind: 'detail' as const, ...toRow(d.columns, detailRow!) }
  const more = childDetails!.results.length > limit
  return {
    line,
    child_subjects: childSubjects!.results.map((r) => toRow(s.columns, r)),
    details: childDetails!.results.slice(0, limit).map((r) => toRow(d.columns, r)),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
    locations: locations!.results,
    origins: origins!.results,
  } as LineResult
}

const ROOT_SELECT = ['expenditure_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind', 'total_yen']

export interface ExpenditureListQuery {
  jurisdiction_code?: string
  fiscal_year?: number
  document_kind?: string
  account_name?: string
  page_size: number
  page_token?: string
}

type Root = Omit<Expenditure, 'kan' | 'origins'>
type KanRow = Expenditure['kan'][number] & { expenditure_id: string }
type RootOrigin = Expenditure['origins'][number] & { expenditure_id: string } & Record<string, unknown>

const LIST_FILTERS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name'] as const

const groupBy = <T extends { expenditure_id: string }>(rows: T[]) => {
  const out = new Map<string, T[]>()
  for (const r of rows) (out.get(r.expenditure_id) ?? out.set(r.expenditure_id, []).get(r.expenditure_id)!).push(r)
  return out
}

export async function listExpenditures(ctx: Ctx, input: ExpenditureListQuery): Promise<{ expenditures: Expenditure[]; next_page_token: string | null }> {
  const { db } = ctx
  const filters = LIST_FILTERS.filter((k) => input[k] !== undefined)
  const where = filters.length ? filters.map((k) => `e."${k}" = ?`).join(' AND ') : '1 = 1'
  const fp = ['expenditures', ...filters.map((k) => [k, input[k]])]
  const offset = await decodeToken(input.page_token, fp)
  const ordered = (columns: string) =>
    `SELECT ${columns} FROM ${COVERAGE_TABLE} e WHERE ${where} ` +
    `ORDER BY e."jurisdiction_code", e."fiscal_year", e."document_kind", e."amendment_number", e."account_kind" <> '一般会計', e."account_name", e."expenditure_id" LIMIT ? OFFSET ?`
  const page = ordered('e."expenditure_id"')
  const params = [...filters.map((k) => input[k]!), input.page_size + 1, offset]
  const originColumns = ORIGIN_SELECT_LIST.split(', ').map((c) => `o.${c}`).join(', ')
  const [roots, kan, origins] = await db.batch([
    db.prepare(ordered(ROOT_SELECT.map((c) => `e."${c}"`).join(', '))).bind(...params),
    db.prepare(
      `SELECT s."expenditure_id", s."subject_id", s."code", s."name", s."amount_yen", l."source_page" AS "page", l."origin_id" ` +
        `FROM (${page}) p JOIN ${SUBJECT_TABLE.table} s ON s."expenditure_id" = p."expenditure_id" ` +
        `LEFT JOIN ${LOCATION_TABLE} l ON l."line_id" = s."subject_id" ` +
        `WHERE s."level" = 'kan' ORDER BY s."expenditure_id", CAST(s."code" AS INTEGER), s."code", s."subject_id"`
    ).bind(...params),
    db.prepare(
      `SELECT k."expenditure_id", ${originColumns} FROM (${page}) p JOIN expenditure_origin_link k ON k."expenditure_id" = p."expenditure_id" ` +
        `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = k."origin_id" ORDER BY k."expenditure_id", o."origin_id"`
    ).bind(...params),
  ])
  const kanOf = groupBy(kan!.results as KanRow[])
  const originsOf = groupBy(origins!.results as RootOrigin[])
  const all = roots!.results as Root[]
  const more = all.length > input.page_size
  return {
    expenditures: all.slice(0, input.page_size).map((root) => ({
      ...root,
      kan: (kanOf.get(root.expenditure_id) ?? []).map(({ expenditure_id: _, ...k }) => k),
      origins: (originsOf.get(root.expenditure_id) ?? []).map(({ origin_id, title, url, sha256, format }) => ({ origin_id, title, url, sha256, format })),
    })) as Expenditure[],
    next_page_token: more ? await nextToken(offset + input.page_size, fp) : null,
  }
}
