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
