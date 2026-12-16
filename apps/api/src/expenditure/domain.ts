import { z } from 'zod'
import { COFOG_STATUSES, DETAIL_BREAKDOWNS, DocumentKind, MAX_TEXT_LENGTH, Origin, OriginFormat, SUBJECT_LEVELS, Yen } from '../shared/domain'

export const Breakdown = z.enum(DETAIL_BREAKDOWNS).describe('内訳の分け方（風土記の判断）。project 事業・setsu 節・other その他')
export const SubjectLevel = z.enum(SUBJECT_LEVELS).describe('科目の段。kan 款・kou 項・moku 目')
export const CofogStatus = z.enum(COFOG_STATUSES)
export const LocationKind = z.enum(['pdf', 'csv'])


export const MAX_EXPENDITURE_PAGE_SIZE = 1000
export const DEFAULT_EXPENDITURE_PAGE_SIZE = 100

export const AccountName = z.string().min(1).max(MAX_TEXT_LENGTH).regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません').optional().describe('会計の名前（例: 一般会計）。完全一致。')

export const ExpenditureKan = z
  .strictObject({
    subject_id: z.string().describe('款の行の ID。get_expenditure_line の line_id に渡すと項と内訳を辿れる。'),
    code: z.string().nullable().describe('印字された款の番号'),
    name: z.string().describe('印字された款の名前'),
    amount_yen: Yen.nullable().describe('資料区分の額。決算は支出済額、当初予算は予算額。'),
    page: z.int().min(1).nullable().describe('款の名前が印字された出典の頁'),
    origin_id: z.string().nullable().describe('頁が指す出典（origins の origin_id のどれか）'),
  })
  .meta({ id: 'ExpenditureKan' })

export const Expenditure = z
  .strictObject({
    expenditure_id: z.string(),
    jurisdiction_code: z.string(),
    fiscal_year: z.int(),
    document_kind: DocumentKind,
    amendment_number: z.int().nullable(),
    account_name: z.string().describe('出典の会計名'),
    account_kind: z.string().describe('自治体をまたいで揃えた会計の種類'),
    total_yen: Yen.describe('総額（円）。款の行の金額の和（会計の合計）。'),
    kan: z.array(ExpenditureKan).describe('款。番号の順。'),
    origins: z.array(Origin.extend({ format: OriginFormat })).describe('この資料・会計の出典'),
  })
  .meta({ id: 'Expenditure', description: '歳出の根（自治体・年度・資料・会計ごとの1行）と、その総額・款・出典。' })
export type Expenditure = z.infer<typeof Expenditure>
