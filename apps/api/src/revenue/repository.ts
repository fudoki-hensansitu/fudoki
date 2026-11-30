// 歳入の集約の問い合わせ。根・款・出典は1つの batch（トランザクション）で読み、同期の入れ替えをまたいで食い違わないようにする。
import { z } from 'zod'
import { ApiError } from '../shared/domain'
import { AMOUNT_PHASE, DETAIL_LEAF, described, ORIGIN_SELECT_LIST, ORIGIN_TABLE, pathExprs, ROOT_COLUMNS, searchView, selectListOf, TABLES, toRow, type ColumnSpec } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import type { OriginRow as FiscalOriginRow } from '../shared/repository/origin'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { RevenueCategory, type Revenue } from './domain'

// --- 歳入の集約の表（revenue・revenue_subject・revenue_detail・revenue_location と、款の区分の辞書 fiscal_revenue_category） ---
// --- 歳入の科目の検索。歳出の科目と同じ形（根・所属する款・項・目・子の有無を SQL の中で求める） ---

const REVENUE_LEAF: ColumnSpec = {
  name: 'is_leaf',
  type: 'boolean',
  nullable: false,
  description: '科目の子を持たないか（目と、目の無い項・款）。同じ資料の is_leaf の行の和が歳入の総額。',
}
const REVENUE_CATEGORY: ColumnSpec = {
  ...TABLES['fiscal_revenue_category']!.columns.find((c) => c.name === 'category')!,
  nullable: true,
  description:
    '所属する款の歳入の区分（風土記の判断。款の名前で fiscal_revenue_category を引く）。まちの税・国・都道府県から配られるお金・国・都道府県の支出金・借入れ・その他。辞書に無い款（一般会計以外・都道府県など）は NULL。',
}
const revenuePath = pathExprs('x')

/** 歳入の款・項・目。同じ資料・会計の款の和が総額 */
export const REVENUE_SUBJECT_TABLE = searchView(
  'revenue_subjects',
  'revenue_subject',
  ['subject_id', 'node_key', 'parent_subject_id', 'revenue_id', ...ROOT_COLUMNS.slice(0, 4), 'amount_phase', ...ROOT_COLUMNS.slice(4), 'level', 'code', 'name',
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name', 'amount_yen', 'is_leaf', 'category', 'origin_id'],
  {
    ...revenuePath,
    amount_phase: AMOUNT_PHASE,
    is_leaf: `NOT EXISTS (SELECT 1 FROM revenue_subject c WHERE c."parent_subject_id" = x."subject_id")`,
    // 区分は市区町村の一般会計の款だけ（get_revenue と同じ。都道府県はコード6桁の3〜5桁目が 000）
    category: `(SELECT k."category" FROM fiscal_revenue_category k WHERE k."kan_name" = ${revenuePath.kan_name} ` +
      `AND e."account_kind" = '一般会計' AND substr(e."jurisdiction_code", 3, 3) <> '000')`,
  },
  `revenue_subject x JOIN revenue e ON e."revenue_id" = x."revenue_id" ` +
    `LEFT JOIN revenue_subject p ON p."subject_id" = x."parent_subject_id" LEFT JOIN revenue_subject g ON g."subject_id" = p."parent_subject_id"`,
  { is_leaf: REVENUE_LEAF, category: REVENUE_CATEGORY },
  'revenue'
)
/** 歳入の科目の下の内訳（節と、その下の印字）。同じ科目の depth = 1 の和が科目の額。歳出の節マスタとは別の区分 */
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
/** 歳入の科目が印字された位置（line_id は subject_id） */
export const REVENUE_LOCATION_TABLE = 'revenue_location'
export const REVENUE_LOCATION_SELECT_LIST = selectListOf(REVENUE_LOCATION_TABLE)

// --- 表の行。歳出の科目・内訳・位置の行と同じ形 ---

const revenueSubjectShape = described(REVENUE_SUBJECT_TABLE.columns, {
  subject_id: z.string(),
  node_key: z.string(),
  parent_subject_id: z.string().nullable(),
  revenue_id: z.string(),
  jurisdiction_code: z.string(),
  fiscal_year: z.int(),
  document_kind: z.enum(['settlement', 'initial']),
  amendment_number: z.int().nullable(),
  amount_phase: z.enum(['executed', 'approved']),
  account_name: z.string(),
  account_kind: z.string(),
  level: z.enum(['款', '項', '目']),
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

const revenueDetailShape = described(REVENUE_DETAIL_TABLE.columns, {
  detail_id: z.string(),
  node_key: z.string(),
  parent_detail_id: z.string().nullable(),
  subject_id: z.string(),
  revenue_id: z.string(),
  jurisdiction_code: z.string(),
  fiscal_year: z.int(),
  document_kind: z.enum(['settlement', 'initial']),
  amendment_number: z.int().nullable(),
  amount_phase: z.enum(['executed', 'approved']),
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

/** get_revenue の絞り込み（usecase の入力の schema を通った値） */
export interface RevenueFilter {
  jurisdiction_code: string
  fiscal_year?: number
  document_kind?: string
  account_kind?: string
}

type SearchResult<K extends string, R> = { [k in K]: R[] } & { next_page_token: string | null; origins: FiscalOriginRow[] }
type LineResult = { line: RevenueSubjectRow; child_subjects: RevenueSubjectRow[]; locations: RevenueLocationRow[]; origins: FiscalOriginRow[] }


const REVENUE_ROOT_COLUMNS = ['revenue_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind', 'total_yen']

type Root = Omit<Revenue, 'kan' | 'origins'>
type Kan = Revenue['kan'][number] & { revenue_id: string }
type OriginRow = Revenue['origins'][number] & { revenue_id: string } & Record<string, unknown>

/** 根を選ぶ条件と、その値。款・出典も同じ条件の根で絞る */
function rootFilter(input: RevenueFilter): { where: string; params: unknown[] } {
  const conds = ['r."jurisdiction_code" = ?']
  const params: unknown[] = [input.jurisdiction_code]
  if (input.fiscal_year !== undefined) conds.push('r."fiscal_year" = ?'), params.push(input.fiscal_year)
  if (input.document_kind !== undefined) conds.push('r."document_kind" = ?'), params.push(input.document_kind)
  if (input.account_kind !== undefined) conds.push('r."account_kind" = ?'), params.push(input.account_kind)
  return { where: conds.join(' AND '), params }
}

/** 自治体の歳入の根と、根ごとの款（区分と印字の頁つき）・出典 */
export async function getRevenue(ctx: Ctx, input: RevenueFilter): Promise<{ revenues: Revenue[] }> {
  const { db } = ctx
  const { where, params } = rootFilter(input)
  const originColumns = ORIGIN_SELECT_LIST.split(', ').map((c) => `o.${c}`).join(', ')
  const [roots, kan, origins] = await db.batch([
    db.prepare(
      `SELECT ${REVENUE_ROOT_COLUMNS.map((c) => `r."${c}"`).join(', ')} FROM revenue r WHERE ${where} ` +
        `ORDER BY r."fiscal_year" DESC, r."document_kind", r."account_kind" <> '一般会計', r."account_name", r."revenue_id"`
    ).bind(...params),
    db.prepare(
      `SELECT s."revenue_id", s."subject_id", s."code", s."name", s."amount_yen", c."category", l."source_page" AS "page", l."origin_id" ` +
        `FROM revenue_subject s JOIN revenue r ON r."revenue_id" = s."revenue_id" ` +
        // 区分は市区町村の一般会計の款だけ（都道府県はコード6桁の3〜5桁目が 000）
        `LEFT JOIN fiscal_revenue_category c ON c."kan_name" = s."name" AND r."account_kind" = '一般会計' AND substr(r."jurisdiction_code", 3, 3) <> '000' ` +
        `LEFT JOIN revenue_location l ON l."line_id" = s."subject_id" ` +
        `WHERE s."level" = '款' AND ${where} ORDER BY s."revenue_id", CAST(s."code" AS INTEGER), s."code", s."subject_id"`
    ).bind(...params),
    db.prepare(
      `SELECT k."revenue_id", ${originColumns} FROM revenue_origin_link k JOIN revenue r ON r."revenue_id" = k."revenue_id" ` +
        `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = k."origin_id" WHERE ${where} ORDER BY k."revenue_id", o."origin_id"`
    ).bind(...params),
  ])
  const kanOf = new Map<string, Kan[]>()
  for (const k of kan!.results as Kan[]) (kanOf.get(k.revenue_id) ?? kanOf.set(k.revenue_id, []).get(k.revenue_id)!).push(k)
  const originsOf = new Map<string, OriginRow[]>()
  for (const o of origins!.results as OriginRow[]) (originsOf.get(o.revenue_id) ?? originsOf.set(o.revenue_id, []).get(o.revenue_id)!).push(o)
  return {
    revenues: (roots!.results as Root[]).map((root) => ({
      ...root,
      kan: (kanOf.get(root.revenue_id) ?? []).map(({ revenue_id: _, ...k }) => k),
      origins: (originsOf.get(root.revenue_id) ?? []).map(({ origin_id, title, url, sha256, format }) => ({ origin_id, title, url, sha256, format })),
    })),
  }
}

const REVENUE_ORIGIN = { table: ORIGIN_TABLE, selectList: ORIGIN_SELECT_LIST }

/** 歳入の科目（款・項・目）の検索。歳出の科目の検索と同じ条件・並び・ページ */
export async function searchRevenueSubjects(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'subjects', RevenueSubjectRow>> {
  const { rows, ...rest } = await searchRows(REVENUE_SUBJECT_TABLE, REVENUE_ORIGIN, ctx, input)
  return { subjects: rows, ...rest } as SearchResult<'subjects', RevenueSubjectRow>
}

/** 歳入の内訳（節）の検索。歳出の内訳の検索と同じ条件・並び・ページ */
export async function searchRevenueDetails(ctx: Ctx, input: SearchQuery): Promise<SearchResult<'details', RevenueDetailRow>> {
  const { rows, ...rest } = await searchRows(REVENUE_DETAIL_TABLE, REVENUE_ORIGIN, ctx, input)
  return { details: rows, ...rest } as SearchResult<'details', RevenueDetailRow>
}

/** 子の科目は少ない（款の下の項、項の下の目）のでページを切らずに返す。上限は D1 の走査を抑えるため */
const MAX_CHILD_SUBJECTS = 1000

/** 歳入の科目と、その子の科目・印字の位置・出典 */
export async function getRevenueLine(ctx: Ctx, input: { line_id: string }): Promise<LineResult> {
  const { db } = ctx
  const id = input.line_id
  const s = REVENUE_SUBJECT_TABLE
  const childIds = `SELECT "subject_id" FROM revenue_subject WHERE "parent_subject_id" = ? LIMIT ?`
  const ids = `SELECT ? UNION ALL SELECT * FROM (${childIds})`
  const idParams = [id, id, MAX_CHILD_SUBJECTS]
  const [line, children, locations, origins] = await db.batch([
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "subject_id" = ?`).bind(id),
    db.prepare(`SELECT ${s.selectList} FROM ${s.table} WHERE "parent_subject_id" = ? ORDER BY CAST("code" AS INTEGER), "code", "subject_id" LIMIT ?`).bind(id, MAX_CHILD_SUBJECTS),
    db.prepare(`SELECT ${REVENUE_LOCATION_SELECT_LIST} FROM ${REVENUE_LOCATION_TABLE} WHERE line_id IN (${ids}) ORDER BY line_id`).bind(...idParams),
    db
      .prepare(`SELECT ${ORIGIN_SELECT_LIST} FROM ${ORIGIN_TABLE} WHERE origin_id IN (SELECT origin_id FROM revenue_subject WHERE subject_id IN (${ids})) ORDER BY origin_id`)
      .bind(...idParams),
  ])
  const row = line!.results[0]
  if (!row) throw new ApiError(404, 'NOT_FOUND', `歳入の行が見つかりません: ${id}`)
  return {
    line: toRow(s.columns, row),
    child_subjects: children!.results.map((r) => toRow(s.columns, r)),
    locations: locations!.results,
    origins: origins!.results,
  } as LineResult
}
