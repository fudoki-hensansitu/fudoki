import { z } from 'zod'
import { ANY_ID, ApiError, nameOf, ResourceName } from '../shared/domain'
import { columnsOf, described, selectListOf, toRow } from '../shared/repository/columns'
import { D1_MAX_BINDS_PER_STATEMENT, type Ctx, type ParentCheck } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { DEFAULT_JURISDICTION_PAGE_SIZE } from './domain'

export const JURISDICTION_TABLE = 'jurisdiction'
const JURISDICTION_COLUMNS = columnsOf(JURISDICTION_TABLE)
const JURISDICTION_SELECT_LIST = selectListOf(JURISDICTION_TABLE)

export const JurisdictionName = ResourceName('jurisdiction', '自治体の name。jurisdictions/ の後ろが6桁の自治体コード')

export const JurisdictionRow = z
  .strictObject({
    name: JurisdictionName,
    display_name: described('jurisdiction', { name: z.string() }).name,
    ...described('jurisdiction', {
      prefecture_code: z.string(),
      prefecture_name: z.string(),
      ocd_id: z.string(),
      official_url: z.string().nullable(),
    }),
  })
  .meta({ id: 'Jurisdiction', description: '自治体（都道府県・市区町村）。' })
export type JurisdictionRow = z.infer<typeof JurisdictionRow>

const toJurisdiction = (raw: Record<string, unknown>): JurisdictionRow => {
  const { jurisdiction_code, name, ...rest } = toRow(JURISDICTION_COLUMNS, raw) as Record<string, unknown>
  return { name: nameOf('jurisdiction', String(jurisdiction_code)), display_name: name, ...rest } as unknown as JurisdictionRow
}

export interface ListInput {
  display_name?: string
  code?: string
  prefecture_code?: string
  page_size?: number
  page_token?: string
}

export async function listJurisdictions(ctx: Ctx, input: ListInput): Promise<{ jurisdictions: JurisdictionRow[]; next_page_token: string | null }> {
  const { db } = ctx
  const name = input.display_name?.normalize('NFKC').trim() || undefined
  const code = input.code
  const prefecture = input.prefecture_code
  const limit = input.page_size ?? DEFAULT_JURISDICTION_PAGE_SIZE
  const conds: string[] = []
  const params: string[] = []
  if (name !== undefined) {
    conds.push('(instr("name", ?) > 0 OR instr("prefecture_name", ?) = 1)')
    params.push(name, name)
  }
  if (code !== undefined) {
    const isCodeWithoutCheckDigit = code.length === 5
    conds.push(isCodeWithoutCheckDigit ? 'substr("jurisdiction_code", 1, 5) = ?' : '"jurisdiction_code" = ?')
    params.push(code)
  }
  if (prefecture !== undefined) {
    conds.push('"prefecture_code" = ?')
    params.push(prefecture)
  }
  const where = conds.length > 0 ? conds.join(' AND ') : '1 = 1'
  const order = name !== undefined ? 'instr("name", ?) <> 1, "jurisdiction_code"' : '"jurisdiction_code"'
  const orderParams = name !== undefined ? [name] : []
  const fp = ['jurisdictions', name ?? null, code ?? null, prefecture ?? null]
  const offset = await decodeToken(input.page_token, fp)
  const { results } = await db
    .prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .bind(...params, ...orderParams, limit + 1, offset)
    .all()
  return {
    jurisdictions: results.slice(0, limit).map((r) => toJurisdiction(r)),
    next_page_token: results.length > limit ? await nextToken(offset + limit, fp) : null,
  }
}

const jurisdictionNotFound = (code: string) => new ApiError(404, 'NOT_FOUND', `自治体が見つかりません: ${code}`)

export const jurisdictionParent = (ctx: Ctx, code: string): ParentCheck => ({
  found: ctx.db.prepare(`SELECT 1 AS "found" FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" = ? LIMIT 1`).bind(code),
  notFound: () => jurisdictionNotFound(code),
})

export const jurisdictionParentOrAny = (ctx: Ctx, code: string): ParentCheck | null => (code === ANY_ID ? null : jurisdictionParent(ctx, code))

export async function getJurisdiction(ctx: Ctx, code: string): Promise<JurisdictionRow> {
  const raw = await ctx.db.prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" = ?`).bind(code).first()
  if (!raw) throw jurisdictionNotFound(code)
  return toJurisdiction(raw)
}

export async function namesOf(ctx: Ctx, codes: string[]): Promise<Record<string, string>> {
  if (!codes.length) return {}
  const chunks = Array.from({ length: Math.ceil(codes.length / D1_MAX_BINDS_PER_STATEMENT) }, (_, i) => codes.slice(i * D1_MAX_BINDS_PER_STATEMENT, (i + 1) * D1_MAX_BINDS_PER_STATEMENT))
  const pages = await ctx.db.batch<{ jurisdiction_code: string; name: string }>(
    chunks.map((c) =>
      ctx.db.prepare(`SELECT "jurisdiction_code", "name" FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" IN (${c.map(() => '?').join(', ')})`).bind(...c)
    )
  )
  return Object.fromEntries(pages.flatMap((p) => p.results).map((r) => [r.jurisdiction_code, r.name]))
}
