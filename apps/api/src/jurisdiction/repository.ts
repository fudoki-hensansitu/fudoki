// 自治体の集約の問い合わせ。自治体の表だけを読む（収録の範囲は歳出・評価の集約の操作で引く）。
import { z } from 'zod'
import { ApiError } from '../shared/domain'
import { columnsOf, described, selectListOf, toRow } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { DEFAULT_JURISDICTION_PAGE_SIZE } from './domain'

/** 自治体マスタ。収録の無い自治体も含む全自治体 */
export const JURISDICTION_TABLE = 'jurisdiction'
const JURISDICTION_COLUMNS = columnsOf(JURISDICTION_TABLE)
const JURISDICTION_SELECT_LIST = selectListOf(JURISDICTION_TABLE)

export const JurisdictionRow = z
  .strictObject(
    described('jurisdiction', {
      jurisdiction_code: z.string(),
      name: z.string(),
      prefecture_code: z.string(),
      prefecture_name: z.string(),
      ocd_id: z.string(),
      official_url: z.string().nullable(),
    })
  )
  .meta({ id: 'Jurisdiction', description: '自治体（都道府県・市区町村）。' })
export type JurisdictionRow = z.infer<typeof JurisdictionRow>

export interface ListInput {
  name?: string
  code?: string
  prefecture_code?: string
  page_size?: number
  page_token?: string
}

export async function listJurisdictions(ctx: Ctx, input: ListInput): Promise<{ jurisdictions: JurisdictionRow[]; next_page_token: string | null }> {
  const { db } = ctx
  const name = input.name?.normalize('NFKC').trim() || undefined
  const code = input.code
  const prefecture = input.prefecture_code
  const limit = input.page_size ?? DEFAULT_JURISDICTION_PAGE_SIZE
  const conds: string[] = []
  const params: string[] = []
  if (name !== undefined) {
    // 名前の部分一致か、都道府県名の頭の一致（「東京」で東京都の自治体を全部返す）
    conds.push('(instr("name", ?) > 0 OR instr("prefecture_name", ?) = 1)')
    params.push(name, name)
  }
  if (code !== undefined) {
    // 5桁は検査数字を除いた同じコード。検査数字は先頭5桁で決まるので、先頭5桁の一致で一つに決まる
    conds.push(code.length === 5 ? 'substr("jurisdiction_code", 1, 5) = ?' : '"jurisdiction_code" = ?')
    params.push(code)
  }
  if (prefecture !== undefined) {
    conds.push('"prefecture_code" = ?')
    params.push(prefecture)
  }
  const where = conds.length > 0 ? conds.join(' AND ') : '1 = 1'
  // 名前で絞るときは、名前がその語で始まる自治体を先に並べる
  const order = name !== undefined ? 'instr("name", ?) <> 1, "jurisdiction_code"' : '"jurisdiction_code"'
  const orderParams = name !== undefined ? [name] : []
  const fp = ['jurisdictions', name ?? null, code ?? null, prefecture ?? null]
  const offset = await decodeToken(input.page_token, fp)
  const { results } = await db
    .prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...params, ...orderParams, limit + 1, offset)
    .all()
  return {
    jurisdictions: results.slice(0, limit).map((r) => toRow(JURISDICTION_COLUMNS, r) as JurisdictionRow),
    next_page_token: results.length > limit ? await nextToken(offset + limit, fp) : null,
  }
}

export async function getJurisdiction(ctx: Ctx, code: string): Promise<JurisdictionRow> {
  const raw = await ctx.db.prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" = ?`).bind(code).first()
  if (!raw) throw new ApiError(404, 'NOT_FOUND', `自治体が見つかりません: ${code}`)
  return toRow(JURISDICTION_COLUMNS, raw) as JurisdictionRow
}

/** 自治体コードの名前（次の質問の候補と、MCP の View が自治体コードの代わりに出す名前） */
export async function namesOf(ctx: Ctx, codes: string[]): Promise<Record<string, string>> {
  if (!codes.length) return {}
  // D1 は1文の bind を100個までに制限するので、100件ずつに分けて1つの batch で読む
  const chunks = Array.from({ length: Math.ceil(codes.length / 100) }, (_, i) => codes.slice(i * 100, i * 100 + 100))
  const pages = await ctx.db.batch<{ jurisdiction_code: string; name: string }>(
    chunks.map((c) =>
      ctx.db.prepare(`SELECT "jurisdiction_code", "name" FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" IN (${c.map(() => '?').join(', ')})`).bind(...c)
    )
  )
  return Object.fromEntries(pages.flatMap((p) => p.results).map((r) => [r.jurisdiction_code, r.name]))
}
