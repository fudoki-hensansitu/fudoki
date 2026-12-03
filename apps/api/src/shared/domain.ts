// 集約をまたいで使う値の型・エラー・入力の上限（docs/adr/0055-api-layers-per-aggregate.md）。zod と型だけを置き、I/O を持たない。
import { z } from 'zod'

export const Yen = z.int().describe('円（整数）')
export const FiscalYear = z.int().min(1900).max(2200).describe('会計年度（西暦。R7年度 = 2025）')
export const JurisdictionCode = z.string().regex(/^\d{6}$/).describe('全国地方公共団体コード（6桁）')
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
/** 行の ID（主キーの組の sha256 の16進） */
export const RowId = (what: string) => z.string().regex(/^[0-9a-f]{64}$/).describe(`${what} (64 lowercase hexadecimal characters).`)

export const OriginFormat = z.enum(['pdf', 'csv'])
export const DocumentKind = z.enum(['initial', 'settlement']).describe('資料区分。initial は当初予算、settlement は決算')

/** 出典。値を取った資料そのもの（公式サイトの URL と、風土記が保存したファイルの指紋） */
export const Origin = z.strictObject({
  origin_id: z.string(),
  title: z.string().describe('資料名'),
  url: z.url().describe('公式サイトの公開 URL（ファイルそのもの）'),
  sha256: Sha256.nullable().describe('風土記が保存したファイルの SHA-256'),
})
export type Origin = z.infer<typeof Origin>

/** 頁つきの出典（評価シートのように、1件が資料の1頁から決まるもの） */
export const PagedOrigin = Origin.extend({ page: z.int().min(1).describe('ファイルの中で1から数えた頁') })
export type PagedOrigin = z.infer<typeof PagedOrigin>

// AIP-193 風のエラー。REST は 4xx/5xx の `{error: {code, message}}`、MCP は isError の tool 結果。
export class ApiError extends Error {
  constructor(
    readonly status: 400 | 401 | 403 | 404 | 413 | 415 | 429 | 503,
    readonly code: 'INVALID_ARGUMENT' | 'UNAUTHENTICATED' | 'PERMISSION_DENIED' | 'NOT_FOUND' | 'UNAVAILABLE' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE' | 'RESOURCE_EXHAUSTED',
    message: string
  ) {
    super(message)
  }
}

export const invalid = (message: string) => new ApiError(400, 'INVALID_ARGUMENT', message)

/** エラーの応答の body（REST・MCP・内部の RPC で同じ形） */
export const errorBody = (code: string, message: string) => ({ error: { code, message } })

// 構造化した問い合わせ入力の上限（ADR 0022）
export const MAX_LIST = 100 // eq / not_eq の個数
export const MAX_TEXT = 200 // 文字列の長さ
export const MAX_BINDS = 90 // fiscal_year（IN の年）と where の bind の総数。D1 は1文の bind が100までで、LIMIT・OFFSET に2つ使う
export const MAX_GLOB_BYTES = 50 // D1 の GLOB のパターンは50バイトまで
export const MAX_OFFSET = 100_000 // page_token の位置の上限。走査する行を抑える
export const MAX_YEARS = 5
export const MAX_ORDER_KEYS = 5
export const DEFAULT_PAGE_SIZE = 100
export const MAX_PAGE_SIZE = 1000
