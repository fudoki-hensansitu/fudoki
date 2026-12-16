import { z } from 'zod'

export { AMOUNT_PHASES, COFOG_STATUSES, DETAIL_BREAKDOWNS, DIRECTION_CODES, GRADES, REVENUE_CATEGORIES, SUBJECT_LEVELS } from '../../../../packages/fiscal/codes'

export const Yen = z.int().describe('円（整数）')
export const FiscalYear = z.int().min(1900).max(2200).describe('会計年度（西暦。R7年度 = 2025）')
export const JurisdictionCode = z.string().regex(/^\d{6}$/).describe('全国地方公共団体コード（6桁）')
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
export const RowId = (what: string) => z.string().regex(/^[0-9a-f]{64}$/).describe(`${what} (64 lowercase hexadecimal characters).`)

export const OriginFormat = z.enum(['pdf', 'csv'])
export const DocumentKind = z.enum(['initial', 'settlement']).describe('資料区分。initial は当初予算、settlement は決算')

export const Origin = z.strictObject({
  origin_id: z.string(),
  title: z.string().describe('資料名'),
  url: z.url().describe('公式サイトの公開 URL（ファイルそのもの）'),
  sha256: Sha256.nullable().describe('風土記が保存したファイルの SHA-256'),
})
export type Origin = z.infer<typeof Origin>

export const ERROR_CODES = [
  'INVALID_ARGUMENT',
  'UNAUTHENTICATED',
  'PERMISSION_DENIED',
  'NOT_FOUND',
  'METHOD_NOT_ALLOWED',
  'NOT_ACCEPTABLE',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'RESOURCE_EXHAUSTED',
  'INTERNAL',
  'UNAVAILABLE',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export const Box = z
  .strictObject({ x0: z.number().nullable(), y0: z.number(), x1: z.number().nullable(), y1: z.number() })
  .meta({ id: 'Box', description: '印字の枠。頁の左上を原点とする pt。x0・x1 は自治体により無いことがある。名称が次の頁へ続く項目は y0 が y1 より大きいことがある。' })

const Print = z.strictObject({
  page: z.int().min(1).nullable().describe('PDF の1始まりの頁。紙面の頁番号ではなく、origin_id が指すファイルの中での番号。CSV では null。'),
  line: z.int().min(1).nullable().describe('CSV の行番号。PDF では null。'),
  box: Box.nullable().describe('PDF の印字の枠。取り込みの表に値が無ければ null。'),
})

export const Location = z
  .strictObject({
    origin_id: z.string(),
    line_id: z.string().describe('kind が subject なら subject_id、detail なら detail_id。'),
    kind: z.enum(['subject', 'detail']),
    name: Print.describe('項目の名前の印字の位置。'),
    amount: Print.describe('金額の印字の位置。'),
  })
  .meta({ id: 'Location', description: '行が印字された出典の位置。' })
export type Location = z.infer<typeof Location>

export type LocationColumns = {
  line_id: string
  origin_id: string
  source_page: number | null
  source_x0: number | null
  source_y0: number | null
  source_x1: number | null
  source_y1: number | null
  amount_source_page: number | null
  amount_source_x0: number | null
  amount_source_y0: number | null
  amount_source_x1: number | null
  amount_source_y1: number | null
  source_line?: number | null
  amount_source_line?: number | null
}

const printOf = (page: number | null, line: number | null | undefined, x0: number | null, y0: number | null, x1: number | null, y1: number | null) => ({
  page,
  line: line ?? null,
  box: y0 === null || y1 === null ? null : { x0, y0, x1, y1 },
})

export const locationOf = (r: LocationColumns, kind: Location['kind']): Location => ({
  origin_id: r.origin_id,
  line_id: r.line_id,
  kind,
  name: printOf(r.source_page, r.source_line, r.source_x0, r.source_y0, r.source_x1, r.source_y1),
  amount: printOf(r.amount_source_page, r.amount_source_line, r.amount_source_x0, r.amount_source_y0, r.amount_source_x1, r.amount_source_y1),
})

export class ApiError extends Error {
  constructor(
    readonly status: 400 | 404 | 413 | 415 | 503,
    readonly code: Extract<ErrorCode, 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'UNAVAILABLE' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE'>,
    message: string,
    readonly field?: string
  ) {
    super(message)
  }
}

export const invalid = (message: string, field?: string) => new ApiError(400, 'INVALID_ARGUMENT', message, field)

export const errorBody = (code: ErrorCode, message: string, field?: string) => ({ error: { code, message, ...(field ? { details: { field } } : {}) } })

export const MAX_EQ_VALUES = 100
export const MAX_TEXT_LENGTH = 200
export const MAX_SEARCH_BINDS = 90
export const MAX_GLOB_BYTES = 50
export const MAX_PAGE_OFFSET = 100_000
export const MAX_YEARS = 5
export const MAX_ORDER_KEYS = 5
export const DEFAULT_PAGE_SIZE = 100
export const MAX_PAGE_SIZE = 1000
