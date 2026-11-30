// 歳出の集約の問い合わせ。行と出典は1つの batch（トランザクション）で読み、同期の入れ替えをまたいで食い違わないようにする。
import { z } from 'zod'
import { ApiError, DEFAULT_PAGE_SIZE, DocumentKind, Yen } from '../shared/domain'
import { COVERAGE_TABLE, DETAIL_TABLE, LOCATION_SELECT_LIST, LOCATION_TABLE, ORIGIN_SELECT_LIST, ORIGIN_TABLE, SUBJECT_TABLE, described, toRow, type Row } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import type { OriginRow } from '../shared/repository/origin'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { Breakdown, COFOG_DIVISIONS, LocationKind } from './domain'

// --- 表の行（docs/prd/aggregate-api/dd.md）。列の型と説明は columns.json から作る ---

const amountPhase = z.enum(['executed', 'approved'])
const level = z.enum(['款', '項', '目'])
const docKind = z.enum(['settlement', 'initial'])

/** 科目と内訳に共通の、根で決まる列と科目の経路 */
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
  level,
  code: z.string().nullable(),
  name: z.string(),
  amount_yen: z.int(),
  is_leaf: z.boolean(),
  cofog_status: z.string().nullable(),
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

// --- 歳出の根（資料×会計）。収録の範囲と、その総額・分野の額 ---

/** 総額（款の和）・COFOG の大分類ごとの額（末端の科目の和）・分類の無い額（総額との差）の列 */
export const AMOUNT_COLUMNS = ['total_yen', ...COFOG_DIVISIONS.map((d) => `cofog_${d}_yen` as const), 'cofog_unclassified_yen'] as const

/** 歳出の根の1行（資料×会計）と、その額 */
export const ExpenditureTotals = z
  .strictObject(
    described('expenditure', {
      expenditure_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      document_kind: DocumentKind,
      amendment_number: z.int().nullable(),
      account_name: z.string(),
      account_kind: z.string(),
      ...(Object.fromEntries(AMOUNT_COLUMNS.map((c) => [c, Yen.nullable()])) as Record<(typeof AMOUNT_COLUMNS)[number], z.ZodNullable<typeof Yen>>),
    })
  )
  .meta({ id: 'Expenditure', description: '歳出の根（自治体・年度・資料・会計ごとの1行）と、その総額・分野の額。' })
export type ExpenditureTotals = z.infer<typeof ExpenditureTotals>


type SearchResult<K extends string, R> = { [k in K]: R[] } & { next_page_token: string | null; origins: OriginRow[] }
type Line = ({ kind: 'subject' } & SubjectRow) | ({ kind: 'detail' } & DetailRow)
type LineResult = { line: Line; child_subjects: SubjectRow[]; details: Record<string, DetailRow[]>; next_page_token: string | null; locations: LocationRow[]; origins: OriginRow[] }


const EXPENDITURE_ORIGIN = { table: ORIGIN_TABLE, selectList: ORIGIN_SELECT_LIST }

export async function searchSubjects(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'subjects', SubjectRow>> {
  const { rows, ...rest } = await searchRows(SUBJECT_TABLE, EXPENDITURE_ORIGIN, ctx, input)
  return { subjects: rows, ...rest } as SearchResult<'subjects', SubjectRow>
}

export async function searchDetails(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'details', DetailRow>> {
  const { rows, ...rest } = await searchRows(DETAIL_TABLE, EXPENDITURE_ORIGIN, ctx, input)
  return { details: rows, ...rest } as SearchResult<'details', DetailRow>
}

/** 印字の位置と出典を、取得した行の ID の集合から引く文（1つの batch に入れる）。 */
const locationsOf = (ctx: Ctx, ids: string) =>
  ctx.db.prepare(`SELECT ${LOCATION_SELECT_LIST} FROM ${LOCATION_TABLE} WHERE line_id IN (${ids}) ORDER BY line_id`)
const originsOf = (ctx: Ctx, ids: string) =>
  ctx.db.prepare(
    `SELECT ${ORIGIN_SELECT_LIST} FROM ${ORIGIN_TABLE} WHERE origin_id IN (SELECT origin_id FROM ${LOCATION_TABLE} WHERE line_id IN (${ids})) ORDER BY origin_id`
  )

/** 子の科目は少ない（款の下の項、項の下の目）のでページを切らずに返す。上限は D1 の走査を抑えるため */
const MAX_CHILD_SUBJECTS = 1000

const groupByBreakdown = (rows: Row[]) => {
  const out: Record<string, Row[]> = {}
  for (const r of rows) (out[String(r.breakdown)] ??= []).push(r)
  return out
}

export interface LineInput {
  line_id: string
  page_size?: number
  page_token?: string
}

/** 歳出の行を科目・内訳のどちらの表からも引く。科目なら子の科目と直下の内訳、内訳なら子の内訳（どちらも内訳はページ） */
export async function getLine(ctx: Ctx, input: LineInput): Promise<LineResult> {
  const { db } = ctx
  const id = input.line_id
  const limit = input.page_size ?? DEFAULT_PAGE_SIZE
  const fp = ['get_expenditure_line', id]
  const offset = await decodeToken(input.page_token, fp)
  const s = SUBJECT_TABLE
  const d = DETAIL_TABLE
  // 子の内訳: 科目の直下（depth = 1）か、内訳の子。id はどちらかの表にしか無い
  const kidsWhere = `("parent_detail_id" = ? OR ("subject_id" = ? AND "depth" = 1))`
  const kidIds = `SELECT "detail_id" FROM ${d.table} WHERE ${kidsWhere} ORDER BY "breakdown", "detail_id" LIMIT ? OFFSET ?`
  const childIds = `SELECT "subject_id" FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY "code", "subject_id" LIMIT ?`
  const ids = `SELECT ? UNION ALL SELECT * FROM (${childIds}) UNION ALL SELECT * FROM (${kidIds})`
  const idParams = [id, id, MAX_CHILD_SUBJECTS, id, id, limit, offset]
  const [subject, detail, children, kids, locations, origins] = await db.batch([
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "subject_id" = ?`).bind(id),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE "detail_id" = ?`).bind(id),
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY "code", "subject_id" LIMIT ?`).bind(id, MAX_CHILD_SUBJECTS),
    db.prepare(`SELECT ${d.selectList} FROM ${d.table} WHERE ${kidsWhere} ORDER BY "breakdown", "detail_id" LIMIT ? OFFSET ?`).bind(id, id, limit + 1, offset),
    locationsOf(ctx, ids).bind(...idParams),
    originsOf(ctx, ids).bind(...idParams),
  ])
  const subjectRow = subject!.results[0]
  const detailRow = detail!.results[0]
  if (!subjectRow && !detailRow) throw new ApiError(404, 'NOT_FOUND', `歳出の行が見つかりません: ${id}`)
  const line = subjectRow ? { kind: 'subject' as const, ...toRow(s.columns, subjectRow) } : { kind: 'detail' as const, ...toRow(d.columns, detailRow!) }
  const more = kids!.results.length > limit
  return {
    line,
    child_subjects: children!.results.map((r) => toRow(s.columns, r)),
    details: groupByBreakdown(kids!.results.slice(0, limit).map((r) => toRow(d.columns, r))),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
    locations: locations!.results,
    origins: origins!.results,
  } as LineResult
}

const TOTALS_SELECT = ['expenditure_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind', ...AMOUNT_COLUMNS].map((c) => `"${c}"`).join(', ')

export interface ExpenditureListQuery {
  jurisdiction_code?: string
  fiscal_year?: number
  document_kind?: string
  account_name?: string
  page_size: number
  page_token?: string
}

/** 歳出の根を、自治体・年度・資料区分・会計で絞って並べる（自治体・年度・資料区分の順、同じ資料は一般会計が先） */
export async function listExpenditures(ctx: Ctx, input: ExpenditureListQuery): Promise<{ expenditures: ExpenditureTotals[]; next_page_token: string | null }> {
  const filters = (['jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name'] as const).filter((k) => input[k] !== undefined)
  const where = filters.length ? filters.map((k) => `"${k}" = ?`).join(' AND ') : '1 = 1'
  const fp = ['expenditures', ...filters.map((k) => [k, input[k]])]
  const offset = await decodeToken(input.page_token, fp)
  const sql =
    `SELECT ${TOTALS_SELECT} FROM ${COVERAGE_TABLE} WHERE ${where} ` +
    `ORDER BY "jurisdiction_code", "fiscal_year", "document_kind", "amendment_number", "account_kind" <> '一般会計', "account_name", "expenditure_id" LIMIT ? OFFSET ?`
  const { results } = await ctx.db.prepare(sql).bind(...filters.map((k) => input[k]!), input.page_size + 1, offset).all<ExpenditureTotals>()
  const more = results.length > input.page_size
  return { expenditures: results.slice(0, input.page_size), next_page_token: more ? await nextToken(offset + input.page_size, fp) : null }
}
