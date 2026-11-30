// 自治体の集約の問い合わせ。自治体と収録範囲を1つの batch で読み、同期の入れ替えをまたいで食い違わないようにする。
import { z } from 'zod'
import { ApiError, DocumentKind } from '../shared/domain'
import {
  COVERAGE_TABLE,
  described,
  EVALUATION_TABLE,
  JURISDICTION_COLUMNS,
  JURISDICTION_SELECT_LIST,
  JURISDICTION_TABLE,
  ORIGIN_LINK_TABLE,
  ORIGIN_TABLE,
  toRow,
} from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { decodeToken, nextToken } from '../shared/repository/paging'
import { DEFAULT_JURISDICTION_PAGE_SIZE } from './domain'

// --- 表の行（docs/prd/aggregate-api/dd.md）。一覧は要約、1つの自治体は会計ごとの出典まで ---

export const CoverageOrigin = z
  .strictObject(described('fiscal_origin', { origin_id: z.string(), title: z.string(), url: z.string(), format: z.string() }))
  .meta({ id: 'CoverageOrigin', description: '明細が指す出典（予算書・決算書の1冊）。' })

const coverageAccount = described('expenditure', { account_name: z.string(), account_kind: z.string() })
const coverageOf = <A extends z.ZodObject>(account: A, id: string) =>
  z
    .strictObject({
      fiscal_year: z.int().describe('会計年度（西暦）'),
      document_kind: DocumentKind,
      accounts: z.array(account).describe('明細がある会計。一般会計が先。'),
    })
    .meta({ id, description: '明細がある年度・資料区分と、その会計。' })

export const Coverage = coverageOf(z.strictObject(coverageAccount), 'Coverage')
export const CoverageWithOrigins = coverageOf(
  z.strictObject({ ...coverageAccount, origins: z.array(CoverageOrigin).describe('この会計の明細が指す出典すべて。') }),
  'CoverageWithOrigins'
)
export type Coverage = z.infer<typeof Coverage>
export type CoverageWithOrigins = z.infer<typeof CoverageWithOrigins>

export const COVERAGE_HELP =
  '収録範囲（年度の昇順、同じ年度は当初予算・決算の順）。空なら、この自治体の明細は収録していない。明細があることを示し、会計全体・全事業を収録し終えたことは保証しない。'

export const jurisdictionFields = described('jurisdiction', {
  jurisdiction_code: z.string(),
  name: z.string(),
  prefecture_code: z.string(),
  prefecture_name: z.string(),
  ocd_id: z.string(),
  official_url: z.string().nullable(),
})
const EvaluationRef = z
  .strictObject({ evaluation_id: z.string(), fiscal_year: z.int().describe('評価した事業を行った年度') })
  .meta({ id: 'EvaluationRef', description: '収録した事業評価の年度。get_evaluation に evaluation_id を渡す。' })
export const refs = {
  evaluations: z.array(EvaluationRef).describe('収録した事業評価（年度の昇順）。'),
}

/** 一覧の1行（要約） */
export const JurisdictionSummary = z
  .strictObject({
    ...jurisdictionFields,
    coverage: z.array(Coverage).describe(COVERAGE_HELP),
    ...refs,
  })
  .meta({ id: 'JurisdictionSummary', description: '自治体と、その収録範囲の要約。' })
export type JurisdictionSummary = z.infer<typeof JurisdictionSummary>


/** 1つの自治体（会計ごとの出典まで） */
export const JurisdictionDetailRow = z.strictObject({
  ...jurisdictionFields,
  coverage: z.array(CoverageWithOrigins).describe(COVERAGE_HELP),
  ...refs,
})
type JurisdictionDetailRow = z.infer<typeof JurisdictionDetailRow>


interface CoverageRow {
  jurisdiction_code: string
  fiscal_year: number
  document_kind: string
  account_name: string
  account_kind: string
  origin_id?: string
  title?: string
  url?: string
  format?: string
}

/** 自治体コード順に並んだ行を、自治体 → 年度・資料区分 → 会計（→ 出典）の入れ子にする（行の順を保つ）。 */
function nestCoverage(rows: CoverageRow[], withOrigins: boolean) {
  const out = new Map<string, CoverageWithOrigins[]>()
  for (const r of rows) {
    const list = out.get(r.jurisdiction_code) ?? []
    out.set(r.jurisdiction_code, list)
    let cov = list.at(-1)
    if (!cov || cov.fiscal_year !== r.fiscal_year || cov.document_kind !== r.document_kind) {
      cov = { fiscal_year: r.fiscal_year, document_kind: r.document_kind as Coverage['document_kind'], accounts: [] }
      list.push(cov)
    }
    let account = cov.accounts.at(-1)
    if (!account || account.account_name !== r.account_name) {
      account = { account_name: r.account_name, account_kind: r.account_kind, origins: [] }
      cov.accounts.push(account)
    }
    if (withOrigins) account.origins.push({ origin_id: r.origin_id!, title: r.title!, url: r.url!, format: r.format! })
  }
  return out
}

const coverageSql = (codes: string, withOrigins: boolean) =>
  withOrigins
    ? `SELECT c."jurisdiction_code", c."fiscal_year", c."document_kind", c."account_name", c."account_kind", o."origin_id", o."title", o."url", o."format" ` +
      `FROM ${COVERAGE_TABLE} c JOIN ${ORIGIN_LINK_TABLE} l ON l."expenditure_id" = c."expenditure_id" ` +
      `JOIN ${ORIGIN_TABLE} o ON o."origin_id" = l."origin_id" ` +
      `WHERE c."jurisdiction_code" IN (${codes}) ` +
      `ORDER BY c."jurisdiction_code", c."fiscal_year", c."document_kind", c."account_kind" <> '一般会計', c."account_name", o."title", o."origin_id"`
    : `SELECT DISTINCT c."jurisdiction_code", c."fiscal_year", c."document_kind", c."account_name", c."account_kind" ` +
      `FROM ${COVERAGE_TABLE} c WHERE c."jurisdiction_code" IN (${codes}) ` +
      `ORDER BY c."jurisdiction_code", c."fiscal_year", c."document_kind", c."account_kind" <> '一般会計', c."account_name"`

const yearsSql = (codes: string) =>
  `SELECT "jurisdiction_code", "evaluation_id", "fiscal_year" FROM ${EVALUATION_TABLE} WHERE "jurisdiction_code" IN (${codes}) ` +
  `ORDER BY 1, 3`

type YearRow = { jurisdiction_code: string; evaluation_id: string; fiscal_year: number }

function groupYears(rows: YearRow[]) {
  type Refs = { evaluations: { evaluation_id: string; fiscal_year: number }[] }
  const out = new Map<string, Refs>()
  for (const r of rows) {
    const y = out.get(r.jurisdiction_code) ?? { evaluations: [] }
    out.set(r.jurisdiction_code, y)
    y.evaluations.push({ evaluation_id: r.evaluation_id, fiscal_year: r.fiscal_year })
  }
  return out
}

export interface ListInput {
  name?: string
  code?: string
  prefecture_code?: string
  document_kind?: 'initial' | 'settlement'
  page_size?: number
  page_token?: string
}

export async function listJurisdictions(ctx: Ctx, input: ListInput): Promise<{ jurisdictions: JurisdictionSummary[]; next_page_token: string | null }> {
  const { db } = ctx
  const name = input.name?.normalize('NFKC').trim() || undefined
  const code = input.code
  const prefecture = input.prefecture_code
  const kind = input.document_kind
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
  if (kind !== undefined) {
    conds.push(`"jurisdiction_code" IN (SELECT "jurisdiction_code" FROM ${COVERAGE_TABLE} WHERE "document_kind" = ?)`)
    params.push(kind)
  }
  const where = conds.length > 0 ? conds.join(' AND ') : '1 = 1'
  // 名前で絞るときは、名前がその語で始まる自治体を先に並べる
  const order = name !== undefined ? 'instr("name", ?) <> 1, "jurisdiction_code"' : '"jurisdiction_code"'
  const orderParams = name !== undefined ? [name] : []
  const fp = ['jurisdictions', name ?? null, code ?? null, prefecture ?? null, kind ?? null]
  const offset = await decodeToken(input.page_token, fp)
  const pageSql = `SELECT "jurisdiction_code" FROM ${JURISDICTION_TABLE} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`
  const pageParams = [...params, ...orderParams, limit, offset]
  const [page, coverage, years] = await db.batch([
    db.prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`).bind(...params, ...orderParams, limit + 1, offset),
    db.prepare(coverageSql(pageSql, false)).bind(...pageParams),
    db.prepare(yearsSql(pageSql)).bind(...pageParams),
  ])
  const more = page!.results.length > limit
  const nested = nestCoverage(coverage!.results as unknown as CoverageRow[], false)
  const yearsOf = groupYears(years!.results as unknown as YearRow[])
  return {
    jurisdictions: page!.results.slice(0, limit).map((r) => {
      const code = String(r.jurisdiction_code)
      return {
        ...toRow(JURISDICTION_COLUMNS, r),
        coverage: (nested.get(code) ?? []).map((c) => ({ ...c, accounts: c.accounts.map(({ origins: _, ...a }) => a) })),
        evaluations: yearsOf.get(code)?.evaluations ?? [],
      } as JurisdictionSummary
    }),
    next_page_token: more ? await nextToken(offset + limit, fp) : null,
  }
}

export async function getJurisdiction(ctx: Ctx, code: string): Promise<JurisdictionDetailRow> {
  const { db } = ctx
  const one = '?'
  const [self, coverage, years] = await db.batch([
    db.prepare(`SELECT ${JURISDICTION_SELECT_LIST} FROM ${JURISDICTION_TABLE} WHERE "jurisdiction_code" = ?`).bind(code),
    db.prepare(coverageSql(one, true)).bind(code),
    db.prepare(yearsSql(one)).bind(code),
  ])
  const raw = self!.results[0]
  if (!raw) throw new ApiError(404, 'NOT_FOUND', `自治体が見つかりません: ${code}`)
  const y = groupYears(years!.results as unknown as YearRow[]).get(code)
  return {
    ...toRow(JURISDICTION_COLUMNS, raw),
    coverage: nestCoverage(coverage!.results as unknown as CoverageRow[], true).get(code) ?? [],
    evaluations: y?.evaluations ?? [],
  } as JurisdictionDetailRow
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
