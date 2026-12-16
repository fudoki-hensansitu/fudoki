import { z } from 'zod'
import { COFOG_STATUSES, DETAIL_BREAKDOWNS, DocumentKind, MAX_TEXT_LENGTH, SUBJECT_LEVELS, Yen } from '../shared/domain'

export const Breakdown = z.enum(DETAIL_BREAKDOWNS).describe('内訳の分け方（風土記の判断）。project 事業・setsu 節・other その他')
export const SubjectLevel = z.enum(SUBJECT_LEVELS).describe('科目の段。kan 款・kou 項・moku 目')
export const CofogStatus = z.enum(COFOG_STATUSES)
export const LocationKind = z.enum(['pdf', 'csv'])

export const COFOG_DIVISIONS = ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'] as const

export const UNCOVERED_SOURCES = [
  {
    title: '市町村決算カード（総務省）',
    url: 'https://www.soumu.go.jp/iken/zaisei/card.html',
    description: '市町村ごとの普通会計の決算を、目的別（款）・性質別で1枚にまとめたもの。都道府県別の Excel。',
  },
  {
    title: '地方財政状況調査 市町村分 調査表（e-Stat）',
    url: 'https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755',
    description:
      '全市町村の普通会計の決算。表07〜13「歳出内訳及び財源内訳」が目的別の款・項（一部の款は項まで）を持つ。データセットの「調査年」は決算年度の翌年。',
  },
]

export const MAX_EXPENDITURE_PAGE_SIZE = 1000
export const DEFAULT_EXPENDITURE_PAGE_SIZE = 100

export const AccountName = z.string().min(1).max(MAX_TEXT_LENGTH).regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません').optional().describe('会計の名前（例: 一般会計）。完全一致。')

export const CofogAmount = z
  .strictObject({
    code: z.enum([...COFOG_DIVISIONS, 'unclassified']).describe('COFOG の大分類（01〜10）か unclassified。'),
    amount_yen: Yen.nullable().describe(
      '大分類なら、科目の表の末端の行のうち cofog_code がその大分類かその下の行の金額の和（風土記の判断による分類）。unclassified は total_yen から大分類の額の和を引いた残りで、COFOG コードの無い末端の行（cofog_status が unclassifiable・out_of_scope の目と、目の無い項）と、末端の和に入らない額。全ての code の額を足すと total_yen になる。科目の表に行が無ければ null。'
    ),
  })
  .meta({ id: 'CofogAmount' })

export const Expenditure = z
  .strictObject({
    expenditure_id: z.string(),
    jurisdiction_code: z.string(),
    fiscal_year: z.int(),
    document_kind: DocumentKind,
    amendment_number: z.int().nullable(),
    account_name: z.string().describe('出典の会計名'),
    account_kind: z.string().describe('自治体をまたいで揃えた会計の種類'),
    total_yen: Yen.nullable().describe('総額（円）。款の行の金額の和（会計の合計）。科目の表に行が無ければ null。'),
    cofog: z.array(CofogAmount).describe('COFOG の大分類ごとの額。01〜10、unclassified の順。'),
  })
  .meta({ id: 'Expenditure', description: '歳出の根（自治体・年度・資料・会計ごとの1行）と、その総額・分野の額。' })
export type Expenditure = z.infer<typeof Expenditure>
