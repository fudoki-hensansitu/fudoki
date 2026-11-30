// 構造化した問い合わせ入力（ADR 0022）を SQL にする。列名は許可列の enum からだけ、値はすべて bind し、SQL に連結しない。
// 文字列の構文解析を持たない。列どうしは AND、eq の配列の中は OR（IN）。
// 検索の表を構造化した入力で引き、結果の行が指す出典を同じ batch（トランザクション）で読む。
import { invalid, MAX_GLOB_BYTES, MAX_YEARS } from '../domain'
import { toRow, type FiscalTable } from './columns'
import type { Ctx } from './db'
import { decodeToken, nextToken } from './paging'

/** 検索の入力（usecase の検索の入力の schema を通った値） */
export interface SearchQuery {
  document_kind?: string
  fiscal_year: { min: number; max: number }
  where?: Record<string, Record<string, unknown> | undefined>
  order_by?: { column: string; desc?: boolean }[]
  page_size: number
  page_token?: string
}

type ColumnCondition = Record<string, unknown>

/** 条件が bind する値の数 */
function bindsOf(c: ColumnCondition): number {
  let n = 0
  for (const [key, v] of Object.entries(c)) {
    if (v === undefined || key === 'is_null') continue
    n += Array.isArray(v) ? v.length : 1
  }
  return n
}

export function countBinds(
  fiscalYear: { min: number; max: number },
  where: Record<string, ColumnCondition | undefined> | undefined
): number {
  let n = 1 + Math.max(0, fiscalYear.max - fiscalYear.min + 1) // document_kind（無い表でも数えて上限を揃える）と fiscal_year の IN
  for (const c of Object.values(where ?? {})) if (c !== undefined) n += bindsOf(c)
  return n
}

/** GLOB の特殊文字 `* ? [` を `[*]` `[?]` `[[]` にする。BINARY の index が前方一致に効き、等値と同じ大文字小文字の区別になる。 */
export const globEscape = (text: string) => text.replace(/[*?[]/g, (m) => `[${m}]`)

/** 必須の列（資料区分と年度）は where に書かず、入力の最上位で受ける */
export const REQUIRED_COLUMNS = new Set(['document_kind', 'fiscal_year'])

/** 資料区分・fiscal_year の範囲と where を、値を bind した WHERE に組み立てる。 */
export function buildWhere(
  t: FiscalTable,
  documentKind: string | undefined,
  fiscalYear: { min: number; max: number },
  where: Record<string, ColumnCondition | undefined> | undefined
): { sql: string; params: (string | number)[] } {
  // 範囲（>= AND <=）にすると複合 index の後続の列が効かないので、幅が5年以内の年を IN に展開する。
  const years = Array.from({ length: Math.min(MAX_YEARS, Math.max(0, fiscalYear.max - fiscalYear.min + 1)) }, (_, i) => fiscalYear.min + i)
  const parts = [`"fiscal_year" IN (${years.map(() => '?').join(', ')})`]
  const params: (string | number)[] = [...years]
  if (t.hasDocumentKind) {
    parts.push('"document_kind" = ?')
    params.push(documentKind!)
  }
  const bind = (column: string, op: string, value: string | number) => {
    parts.push(`"${column}" ${op} ?`)
    params.push(value)
  }
  const glob = (column: string, pattern: string) => {
    // 生成後（escape と前後の * を含む）の UTF-8 バイト数で数える
    if (new TextEncoder().encode(pattern).length > MAX_GLOB_BYTES)
      throw invalid(`${column} の prefix・suffix・contains は escape 後に ${MAX_GLOB_BYTES} バイト以内にしてください（* ? [ は 3 バイトになります）`)
    bind(column, 'GLOB', pattern)
  }
  const byJurisdiction = where?.jurisdiction_code?.eq !== undefined
  for (const [column, cond] of Object.entries(where ?? {})) {
    if (cond === undefined) continue
    const type = t.types.get(column)
    if (type === undefined || REQUIRED_COLUMNS.has(column)) throw invalid(`where に使えない列です: ${column}`)
    const list = (key: 'eq' | 'not_eq', negate: boolean) => {
      const values = cond[key] as (string | number)[] | undefined
      if (values === undefined) return
      parts.push(`"${column}" ${negate ? 'NOT IN' : 'IN'} (${values.map(() => '?').join(', ')})`)
      params.push(...values)
    }
    if (type === 'boolean') {
      bind(column, '=', cond.eq ? 1 : 0)
      continue
    }
    // 自治体で絞るときは、IS NULL を索引で引かせない（+）。統計の無い SQLite（D1）は IS NULL を等号と同じに見積もるので、事業の一覧
    // （自治体の eq と parent_project_id の is_null）で親の索引を選び、全国の親の無い事業を読んでから自治体を絞っていた（狛江 R7 で
    // 58,744 行 → 18,024 行、2026-11-30 に本番 D1 で計測）。自治体で絞らないときは、IS NULL の索引が唯一の手掛かりなので残す
    // （外すと project を全部なめる）
    if (cond.is_null !== undefined) parts.push(`${byJurisdiction ? '+' : ''}"${column}" IS ${cond.is_null ? '' : 'NOT '}NULL`)
    if (type === 'string' || type === 'integer') {
      list('eq', false)
      list('not_eq', true)
    }
    if (type === 'string') {
      if (cond.prefix !== undefined) glob(column, `${globEscape(cond.prefix as string)}*`)
      if (cond.suffix !== undefined) glob(column, `*${globEscape(cond.suffix as string)}`)
      if (cond.contains !== undefined) glob(column, `*${globEscape(cond.contains as string)}*`)
    } else {
      if (cond.min !== undefined) bind(column, '>=', cond.min as number)
      if (cond.max !== undefined) bind(column, '<=', cond.max as number)
    }
  }
  return { sql: parts.join(' AND '), params }
}

/** キーを並べ替えた JSON。page_token の指紋に使う。入力は schema を通った有限の深さの JSON。 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null)
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}


/** 出典の表（origin_id が主キー）。行の origin_id から引く */
export interface OriginSource {
  table: string
  selectList: string
}

/** 表の列の条件に足す条件（別の表を引く条件など）。sql は AND でつなぐ */
export interface Condition {
  sql: string
  params: (string | number)[]
}

export const withExtra = (where: Condition, extra: Condition | undefined): Condition =>
  extra ? { sql: `${where.sql} AND ${extra.sql}`, params: [...where.params, ...extra.params] } : where

/**
 * origin が null の表（事業の年度など、行が出典を指さない表）は出典を読まない。合計件数は数えない（一覧と同じだけ D1 を走査するため）。
 * keysOnly は主キーの列だけを返す。SQLite は使わない列の LEFT JOIN（主キーで引く表）を省くので、並べ替えに要る JOIN だけが全候補に走る。
 * 行は呼び出し側が頁の分だけ主キーで引き直す（事業の年度の一覧）
 */
export async function searchRows(t: FiscalTable, origin: OriginSource | null, ctx: Ctx, input: SearchQuery, opts: { extra?: Condition; keysOnly?: boolean } = {}) {
  const { db } = ctx
  const where = withExtra(buildWhere(t, input.document_kind, input.fiscal_year, input.where as never), opts.extra)
  const order = [...(input.order_by ?? [])]
  if (!order.some((k) => k.column === t.primaryKey)) order.push({ column: t.primaryKey })
  const orderSql = order.map((k) => `"${k.column}"${k.desc ? ' DESC' : ''}`).join(', ')
  const { page_size: limit, page_token: token, ...query } = input
  const fp = [`search_${t.kind}`, canonicalJson(query)]
  const offset = await decodeToken(token, fp)
  const results = await db.batch([
    db
      .prepare(`SELECT ${opts.keysOnly ? `"${t.primaryKey}"` : t.selectList} FROM ${t.table} WHERE ${where.sql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`)
      .bind(...where.params, limit + 1, offset),
    ...(origin
      ? [
          db
            .prepare(
              `SELECT ${origin.selectList} FROM ${origin.table} WHERE origin_id IN ` +
                `(SELECT origin_id FROM ${t.table} WHERE ${where.sql} ORDER BY ${orderSql} LIMIT ? OFFSET ?) ORDER BY origin_id`
            )
            .bind(...where.params, limit, offset),
        ]
      : []),
  ])
  const page = results[0]!
  const origins = results[1]
  const more = page.results.length > limit
  return {
    rows: page.results.slice(0, limit).map((r) => toRow(opts.keysOnly ? t.columns.filter((c) => c.name === t.primaryKey) : t.columns, r)),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
    origins: origins?.results ?? [],
  }
}
