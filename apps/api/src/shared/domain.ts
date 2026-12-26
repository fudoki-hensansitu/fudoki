import { z } from 'zod'

import { DETAIL_BREAKDOWNS, DIRECTION_CODES, GRADES, REVENUE_CATEGORIES, SUBJECT_LEVELS } from '../../../../packages/fiscal/codes'
import {
  ANY,
  formatName,
  PARENT_KINDS,
  listParentPattern,
  namePattern,
  parseListParent,
  parseName,
  parseSearchParent,
  searchParentPattern,
  type ChildKind,
  type NameIds,
  type ParentKind,
  type ResourceKind,
} from '../../../../packages/fiscal/names'
import { EXPENDITURE_SETSU_NAMES, type ExpenditureSetsuName } from '../../../../packages/fiscal/setsu-master'

export const Yen = z.int().describe('円（整数）')
export const FiscalYear = z.int().min(1900).max(2200).describe('会計年度（西暦。R7年度 = 2025）')
export const ANY_ID = ANY
export const Sha256 = z.string().regex(/^[0-9a-f]{64}$/)
export const Id = (what: string) => z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/).describe(`${what}（UUID）`)

const NAMED_ENUMS: { name: string; values: readonly string[]; description: string }[] = []

function named<const T extends readonly [string, ...string[]]>(name: string, values: T, description: string) {
  NAMED_ENUMS.push({ name, values, description })
  return z.enum(values)
}

export const OriginFormat = named('OriginFormat', ['pdf', 'csv'], '出典のファイル形式')
export const DocumentKind = named('DocumentKind', ['initial', 'settlement'], '資料区分。initial 当初予算・settlement 決算')
export const SubjectLevel = named('SubjectLevel', SUBJECT_LEVELS, '科目の段。kan 款・kou 項・moku 目')
export const Breakdown = named('Breakdown', DETAIL_BREAKDOWNS, '内訳の分け方（風土記の判断）。project 事業・setsu 節・other その他')
export const SetsuName = named('SetsuName', EXPENDITURE_SETSU_NAMES as [ExpenditureSetsuName, ...ExpenditureSetsuName[]], '歳出の法定の節（地方自治法施行規則の区分）の名称。賃金は2019年度まで')
export const RevenueCategory = named('RevenueCategory', REVENUE_CATEGORIES, '歳入の区分（風土記の判断）。local_tax まちの税・general_grant 国・都道府県から配られるお金・specific_grant 国・都道府県の支出金・borrowing 借入れ・other その他')
export const DirectionCode = named('DirectionCode', DIRECTION_CODES, '事業評価の今後の方向性の区分')
export const Grade = named('Grade', GRADES, '今後の方向性を4つにまとめたもの。A 広げる・B 続ける・C 見直す・D 終える')
export const FirstYearKind = named('FirstYearKind', ['confirmed', 'before_coverage'], '事業の最初の年度の確かさ。confirmed 前の年度の資料があり、そこに無かった・before_coverage 前の年度の資料が無く、それより前は分からない')
export const LastYearKind = named('LastYearKind', ['confirmed', 'latest', 'unknown'], '事業の最後の年度の確かさ。confirmed 次の年度の資料があり、そこに無かった・latest 収録の最新の年度にある・unknown 次の年度の資料がその会計に無い')
export const MeetingKind = named('MeetingKind', ['plenary', 'budget', 'settlement', 'committee', 'special', 'steering'], '会議の種類。plenary 本会議・budget 予算特別委員会・settlement 決算特別委員会・committee 常任委員会・special その他の特別委員会・steering 議会運営委員会')

export const namedEnums = () => NAMED_ENUMS

export const IntLiteral = <const N extends number>(n: N) => z.literal(n).meta({ type: 'integer', const: n })

const EXCLUSIVE_UNIONS = new Set<string>()

export function exclusiveUnion<const T extends readonly [z.ZodObject, z.ZodObject, ...z.ZodObject[]]>(id: string, options: T, description: string) {
  EXCLUSIVE_UNIONS.add(id)
  return z.xor(options).meta({ id, description })
}

export const exclusiveUnions = () => EXCLUSIVE_UNIONS

const ERRORS = {
  INVALID_INPUT: [400, 'INVALID_ARGUMENT'],
  API_KEY_IN_QUERY: [400, 'INVALID_ARGUMENT'],
  API_KEY_MISSING: [401, 'UNAUTHENTICATED'],
  API_KEY_INVALID: [401, 'UNAUTHENTICATED'],
  RESOURCE_NOT_FOUND: [404, 'NOT_FOUND'],
  ROUTE_NOT_FOUND: [404, 'NOT_FOUND'],
  PAGE_TEXT_MISSING: [404, 'NOT_FOUND'],
  PAGE_OUT_OF_RANGE: [404, 'NOT_FOUND'],
  METHOD_NOT_ALLOWED: [405, 'UNIMPLEMENTED'],
  NOT_ACCEPTABLE: [406, 'INVALID_ARGUMENT'],
  PAYLOAD_TOO_LARGE: [413, 'INVALID_ARGUMENT'],
  UNSUPPORTED_MEDIA_TYPE: [415, 'INVALID_ARGUMENT'],
  INSUFFICIENT_BALANCE: [429, 'RESOURCE_EXHAUSTED'],
  INTERNAL_ERROR: [500, 'INTERNAL'],
  SERVICE_SUSPENDED: [503, 'UNAVAILABLE'],
  API_KEY_UNVERIFIABLE: [503, 'UNAVAILABLE'],
} as const satisfies Record<string, readonly [number, string]>
export type ErrorReason = keyof typeof ERRORS
type ErrorOf<R extends ErrorReason> = (typeof ERRORS)[R]
export const ERROR_REASONS = Object.keys(ERRORS) as [ErrorReason, ...ErrorReason[]]
export const ERROR_STATUSES = [...new Set(Object.values(ERRORS).map(([, status]) => status))]
export const ERROR_DOMAIN = 'api.fudoki.dev'

export const Box = z
  .strictObject({ x0: z.number().nullable(), y0: z.number(), x1: z.number().nullable(), y1: z.number() })
  .meta({ id: 'Box', description: '印字の枠。頁の左上を原点とする pt。x0・x1 は自治体により無いことがある。名称が次の頁へ続く項目は y0 が y1 より大きいことがある。' })

export const Printed = z
  .strictObject({ code: z.string().nullable().describe('印字された番号。無ければ null。'), name: z.string().describe('印字された名前') })
  .meta({ id: 'Printed', description: '出典に印字された科目の番号と名前。' })

export const PrintedOrNull = z.union([Printed, z.null()])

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
    url_unavailable_since: z.iso.date().nullable().describe('自治体が url の公開をやめたのを風土記が確かめた日。null は出典を選んだ時点で開けたもの。開けなくなっても url と sha256 は変わらない'),
    format: OriginFormat,
    sha256: Sha256.describe('風土記が保存したファイルの SHA-256'),
  })
  .meta({ id: 'FiscalOrigin', description: '予算書・決算書の1冊（出典）。' })
export type FiscalOrigin = z.infer<typeof FiscalOrigin>

export interface FieldViolation {
  field: string
  description: string
}

export interface ErrorExtras {
  metadata?: Record<string, string>
  fieldViolations?: FieldViolation[]
  retrySeconds?: number
  links?: { description: string; url: string }[]
}

type ApiErrorReason = Extract<ErrorReason, 'INVALID_INPUT' | 'RESOURCE_NOT_FOUND' | 'PAGE_TEXT_MISSING' | 'PAGE_OUT_OF_RANGE' | 'PAYLOAD_TOO_LARGE' | 'UNSUPPORTED_MEDIA_TYPE'>

export class ApiError extends Error {
  readonly code: ErrorOf<ApiErrorReason>[0]
  readonly status: ErrorOf<ApiErrorReason>[1]

  constructor(
    readonly reason: ApiErrorReason,
    message: string,
    readonly extras: ErrorExtras = {}
  ) {
    super(message)
    ;[this.code, this.status] = ERRORS[reason]
  }
}

export const invalid = (message: string, field?: string) => new ApiError('INVALID_INPUT', message, field ? { fieldViolations: [{ field, description: message }] } : {})
export const notFound = (what: string, name: string) => new ApiError('RESOURCE_NOT_FOUND', `${what}が見つかりません: ${name}`, { metadata: { name } })

export type Name<K extends ResourceKind> = string & z.$brand<K>

const MAX_NAME_LENGTH = 300

export const NAME_FORMS: Record<ResourceKind, string> = {
  jurisdiction: 'jurisdictions/{jurisdiction_code}',
  expenditure: 'jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}',
  expenditure_subject: 'jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}/subjects/{subject_id}',
  expenditure_detail: 'jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}/details/{detail_id}',
  revenue: 'jurisdictions/{jurisdiction_code}/revenues/{revenue_id}',
  revenue_subject: 'jurisdictions/{jurisdiction_code}/revenues/{revenue_id}/subjects/{subject_id}',
  revenue_detail: 'jurisdictions/{jurisdiction_code}/revenues/{revenue_id}/details/{detail_id}',
  evaluation: 'jurisdictions/{jurisdiction_code}/evaluations/{evaluation_id}',
  evaluation_sheet: 'jurisdictions/{jurisdiction_code}/evaluations/{evaluation_id}/sheets/{sheet_id}',
  project: 'jurisdictions/{jurisdiction_code}/projects/{project_id}',
  project_year: 'jurisdictions/{jurisdiction_code}/projects/{project_id}/years/{fiscal_year}',
  assembly_meeting: 'jurisdictions/{jurisdiction_code}/assemblyMeetings/{meeting_id}',
  assembly_speech: 'jurisdictions/{jurisdiction_code}/assemblyMeetings/{meeting_id}/speeches/{seq}',
  assembly_member: 'jurisdictions/{jurisdiction_code}/assemblyMembers/{member_id}',
}

const formOf = (kind: ResourceKind) => `${kind} の name（${NAME_FORMS[kind]}）`

export const ResourceName = <K extends ResourceKind>(kind: K, description: string) =>
  z
    .string()
    .max(MAX_NAME_LENGTH)
    .regex(namePattern(kind), `${formOf(kind)}の形ではありません`)
    .brand<K>()
    .describe(`${description}（${NAME_FORMS[kind]}）`)

export const ListParent = <K extends ChildKind>(kind: K, anyJurisdiction: boolean, description: string) =>
  z
    .string()
    .max(MAX_NAME_LENGTH)
    .regex(listParentPattern(kind, anyJurisdiction), `parent が ${anyJurisdiction ? 'jurisdictions/{jurisdiction_code} か jurisdictions/-' : NAME_FORMS[PARENT_KINDS[kind]]} の形ではありません`)
    .describe(description)


export const SearchParent = (kind: 'expenditure' | 'revenue' | 'evaluation' | 'project', description: string) =>
  z
    .string()
    .max(MAX_NAME_LENGTH)
    .regex(searchParentPattern(kind), `parent が ${NAME_FORMS[kind]} の形ではありません（どの段も - でまたげる）`)
    .default(formatName(kind, ANY, ANY))
    .describe(description)

export const nameOf = <K extends ResourceKind>(kind: K, ...ids: NameIds<K>): Name<K> => formatName(kind, ...ids) as Name<K>

export const nameOrNull = <K extends ResourceKind>(kind: K, ...ids: (string | null)[]): Name<K> | null =>
  ids.every((id) => id !== null) ? nameOf(kind, ...(ids as unknown as NameIds<K>)) : null

export function idsOf<K extends ResourceKind>(kind: K, name: string, field = 'name'): NameIds<K> {
  const ids = parseName(kind, name)
  if (!ids) throw invalid(`${field} は ${formOf(kind)}にしてください: ${name}`, field)
  return ids
}

export function listParentIds<K extends ChildKind>(kind: K, anyJurisdiction: boolean, parent: string): NameIds<ParentKind<K>> {
  const ids = parseListParent(kind, anyJurisdiction, parent)
  if (!ids) throw invalid(`parent の形が不正です: ${parent}`, 'parent')
  return ids
}

export function searchParentIds<K extends 'expenditure' | 'revenue' | 'evaluation' | 'project'>(kind: K, parent: string): NameIds<K> {
  const ids = parseSearchParent(kind, parent)
  if (!ids) throw invalid(`parent の形が不正です: ${parent}`, 'parent')
  return ids
}

export function childIdsOf<K extends ResourceKind>(kind: K, name: string, parent: readonly string[], field: string): NameIds<K> {
  const ids = idsOf(kind, name, field)
  if (parent.some((id, i) => (ids as readonly string[])[i] !== id)) throw invalid(`${field} は parent の下の name にしてください: ${name}`, field)
  return ids
}

const detail = <T extends string, B extends object>(type: T, body: B) => ({ '@type': `type.googleapis.com/google.rpc.${type}` as const, ...body })

export function errorBody<R extends ErrorReason>(reason: R, message: string, { metadata = {}, fieldViolations, retrySeconds, links }: ErrorExtras = {}) {
  const [code, status]: ErrorOf<R> = ERRORS[reason]
  return {
    error: {
      code: code as ErrorOf<R>[0],
      message,
      status: status as ErrorOf<R>[1],
      details: [
        detail('ErrorInfo', { reason, domain: ERROR_DOMAIN, metadata }),
        ...(fieldViolations?.length ? [detail('BadRequest', { fieldViolations })] : []),
        ...(retrySeconds === undefined ? [] : [detail('RetryInfo', { retryDelay: `${retrySeconds}s` })]),
        ...(links ? [detail('Help', { links })] : []),
      ],
    },
  }
}

export const MAX_EQ_VALUES = 100
export const MAX_TEXT_LENGTH = 200
export const MAX_SEARCH_BINDS = 90
export const MAX_GLOB_BYTES = 50
export const MAX_PAGE_OFFSET = 100_000
export const MAX_YEARS = 3
export const MAX_ORDER_KEYS = 5
export const DEFAULT_PAGE_SIZE = 100
export const MAX_PAGE_SIZE = 1000
