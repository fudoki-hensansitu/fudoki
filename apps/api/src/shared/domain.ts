import { z } from 'zod'

import { COFOG_STATUSES, DETAIL_BREAKDOWNS, DIRECTION_CODES, GRADES, REVENUE_CATEGORIES, SUBJECT_LEVELS } from '../../../../packages/fiscal/codes'

export { COFOG_STATUSES, DETAIL_BREAKDOWNS, DIRECTION_CODES, GRADES, REVENUE_CATEGORIES, SUBJECT_LEVELS }

export const Yen = z.int().describe('円（整数）')
export const FiscalYear = z.int().min(1900).max(2200).describe('会計年度（西暦。R7年度 = 2025）')
export const JurisdictionCode = z.string().regex(/^\d{6}$/).describe('全国地方公共団体コード（6桁）')
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
export const Id = (what: string) => z.string().regex(/^[0-9a-f]{64}$/).describe(`${what}（64桁の16進数）`)
export const RowId = (what: string) => z.string().regex(/^[0-9a-f]{64}$/).describe(`${what} (64 lowercase hexadecimal characters).`)

const NAMED_ENUMS: { name: string; values: readonly string[]; description: string }[] = []

function named<const T extends readonly [string, ...string[]]>(name: string, values: T, description: string) {
  NAMED_ENUMS.push({ name, values, description })
  return z.enum(values)
}

export const OriginFormat = named('OriginFormat', ['pdf', 'csv'], '出典のファイル形式')
export const DocumentKind = named('DocumentKind', ['initial', 'settlement'], '資料区分。initial 当初予算・settlement 決算')
export const SubjectLevel = named('SubjectLevel', SUBJECT_LEVELS, '科目の段。kan 款・kou 項・moku 目')
export const Breakdown = named('Breakdown', DETAIL_BREAKDOWNS, '内訳の分け方（風土記の判断）。project 事業・setsu 節・other その他')
export const CofogStatus = named('CofogStatus', COFOG_STATUSES, 'COFOG の割り当て（風土記の判断）。assigned 割り当て済み・tentative 暫定・unclassifiable 分類できない・out_of_scope 対象外')
export const RevenueCategory = named('RevenueCategory', REVENUE_CATEGORIES, '歳入の区分（風土記の判断）。local_tax まちの税・general_grant 国・都道府県から配られるお金・specific_grant 国・都道府県の支出金・borrowing 借入れ・other その他')
export const DirectionCode = named('DirectionCode', DIRECTION_CODES, '事業評価の今後の方向性の区分')
export const Grade = named('Grade', GRADES, '今後の方向性を4つにまとめたもの。A 広げる・B 続ける・C 見直す・D 終える')
export const FirstYearKind = named('FirstYearKind', ['confirmed', 'before_coverage'], '事業の最初の年度の確かさ。confirmed 前の年度の資料があり、そこに無かった・before_coverage 前の年度の資料が無く、それより前は分からない')
export const LastYearKind = named('LastYearKind', ['confirmed', 'latest', 'unknown'], '事業の最後の年度の確かさ。confirmed 次の年度の資料があり、そこに無かった・latest 収録の最新の年度にある・unknown 次の年度の資料がその会計に無い')
export const MeetingKind = named('MeetingKind', ['plenary', 'budget', 'settlement', 'committee', 'special', 'steering'], '会議の種類。plenary 本会議・budget 予算特別委員会・settlement 決算特別委員会・committee 常任委員会・special その他の特別委員会・steering 議会運営委員会')

export const namedEnums = () => NAMED_ENUMS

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

export const LegacyLocation = z
  .strictObject({
    origin_id: z.string(),
    line_id: z.string().describe('kind が subject なら subject_id、detail なら detail_id。'),
    kind: z.enum(['subject', 'detail']),
    name: Print.describe('項目の名前の印字の位置。'),
    amount: Print.describe('金額の印字の位置。'),
  })
  .meta({ id: 'LegacyLocation', description: '行が印字された出典の位置。' })
export type LegacyLocation = z.infer<typeof LegacyLocation>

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

export const locationOf = (r: LocationColumns, kind: LegacyLocation['kind']): LegacyLocation => ({
  origin_id: r.origin_id,
  line_id: r.line_id,
  kind,
  name: printOf(r.source_page, r.source_line, r.source_x0, r.source_y0, r.source_x1, r.source_y1),
  amount: printOf(r.amount_source_page, r.amount_source_line, r.amount_source_x0, r.amount_source_y0, r.amount_source_x1, r.amount_source_y1),
})

export const Printed = z
  .strictObject({ code: z.string().nullable().describe('印字された番号。無ければ null。'), name: z.string().describe('印字された名前') })
  .meta({ id: 'Printed', description: '出典に印字された科目の番号と名前。' })

const PdfPrint = z.strictObject({
  page: z.int().min(1).nullable().describe('PDF の1始まりの頁。紙面の頁番号ではなく、origin_id が指すファイルの中での番号。URL に #page=<頁> を付けるとその頁が開く。'),
  box: Box.nullable().describe('印字の枠。取り込みの表に値が無ければ null。'),
})
const CsvPrint = z.strictObject({ line: z.int().min(1).nullable().describe('CSV の行番号。') })

export const PdfLocation = z
  .strictObject({ format: z.literal('pdf'), name: PdfPrint.describe('名前の印字'), amount: PdfPrint.describe('金額の印字') })
  .meta({ id: 'PdfLocation', description: 'PDF の出典（origin_id）の中で、行が印字された頁と枠。' })
export const CsvLocation = z
  .strictObject({ format: z.literal('csv'), name: CsvPrint.describe('名前の行'), amount: CsvPrint.describe('金額の行') })
  .meta({ id: 'CsvLocation', description: 'CSV の出典（origin_id）の中で、行が書かれた行番号。' })
export const Location = z
  .discriminatedUnion('format', [PdfLocation, CsvLocation])
  .meta({ id: 'Location', description: '行が印字された出典（origin_id）の中の位置。format は出典のファイル形式。' })
export type Location = z.infer<typeof Location>
export type PdfLocation = z.infer<typeof PdfLocation>

export type LocationRow = {
  format: string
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
  source_line: number | null
  amount_source_line: number | null
}

const boxOf = (x0: number | null, y0: number | null, x1: number | null, y1: number | null) => (y0 === null || y1 === null ? null : { x0, y0, x1, y1 })

export const toLocation = (r: LocationRow): Location =>
  r.format === 'csv'
    ? { format: 'csv', name: { line: r.source_line }, amount: { line: r.amount_source_line } }
    : {
        format: 'pdf',
        name: { page: r.source_page, box: boxOf(r.source_x0, r.source_y0, r.source_x1, r.source_y1) },
        amount: { page: r.amount_source_page, box: boxOf(r.amount_source_x0, r.amount_source_y0, r.amount_source_x1, r.amount_source_y1) },
      }

export const FiscalOrigin = z
  .strictObject({
    origin_id: z.string(),
    title: z.string().describe('資料名'),
    url: z.url().describe('公式サイトの公開 URL（ファイルそのもの）'),
    format: OriginFormat,
    sha256: Sha256.describe('風土記が保存したファイルの SHA-256'),
  })
  .meta({ id: 'FiscalOrigin', description: '予算書・決算書の1冊（出典）。' })
export type FiscalOrigin = z.infer<typeof FiscalOrigin>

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
