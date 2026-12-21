import { z } from 'zod'
import { DocumentKind, FiscalYear, JurisdictionCode, Origin, OriginFormat, Yen } from '../shared/domain'

export const CofogCertainty = z.enum(['assigned', 'tentative'])
export const CofogUnclassified = z.enum(['unclassifiable', 'out-of-scope'])
export const Breakdown = z.enum(['事業', '節', 'その他']).describe('内訳の分け方（風土記の判断）')
export const LocationKind = z.enum(['pdf', 'csv'])

export const Account = z.strictObject({
  name: z.string().describe('出典の会計名'),
  kind: z.string().describe('自治体共通の会計の種類（account_kind_map の値）'),
})

export const ExpenditureOrigin = Origin.extend({ format: OriginFormat })

export const Box = z.strictObject({ x0: z.number().nullable(), y0: z.number().nullable(), x1: z.number().nullable(), y1: z.number().nullable() })

export const Location = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('pdf'),
    origin_id: z.string(),
    page: z.int().min(1).describe('名前が印字された頁（ファイルの中で1から数える）'),
    box: Box,
    amount_page: z.int().min(1).nullable(),
    amount_box: Box.nullable().describe('1つの印字が全額のときだけ'),
  }),
  z.strictObject({
    kind: z.literal('csv'),
    origin_id: z.string(),
    line: z.int().min(1).describe('名前の行（ファイルの中の物理行）'),
    amount_line: z.int().min(1).nullable(),
  }),
])
export type Location = z.infer<typeof Location>

export const Field = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('classified'), certainty: CofogCertainty, cofog_code: z.string() }),
  z.strictObject({ kind: z.literal('unclassified'), reason: CofogUnclassified }),
])
export type Field = z.infer<typeof Field>

const detailCommon = {
  detail_id: z.string(),
  heading: z.string().describe('段の名前（内訳1・事項・節…。印字の見出し）'),
  name: z.string().describe('資料のまま'),
  setsu_id: z.string().nullable().describe('法定の節（節マスタに当たった行だけ）'),
  interfund_transfer_to: z.string().nullable().describe('他の会計への繰出金のときの受け手の会計の種類'),
  amount_yen: Yen.nullable(),
  location: Location,
}

export type Detail =
  | { kind: 'project'; department: string | null; children: Detail[] } & DetailCommon
  | { kind: 'other'; breakdown: '節' | 'その他'; children: Detail[] } & DetailCommon
type DetailCommon = z.infer<z.ZodObject<typeof detailCommon>>
export const Detail: z.ZodType<Detail> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    z.strictObject({ ...detailCommon, kind: z.literal('project'), department: z.string().nullable().describe('所管課（名前とは別の欄・行に印字された課、名前の最後の【】、または末尾の [課] など）'), children: z.array(Detail) }),
    z.strictObject({ ...detailCommon, kind: z.literal('other'), breakdown: z.enum(['節', 'その他']), children: z.array(Detail) }),
  ])
)

const subjectCommon = {
  subject_id: z.string(),
  code: z.string().nullable().describe('資料に印字された番号。同じ親の中でだけ重ならない'),
  name: z.string(),
  amount_yen: Yen.describe('子の科目の和と合う（資料の印字が合わないところは宣言済みのずれ）'),
  location: Location,
}
export const Moku = z.strictObject({
  ...subjectCommon,
  field: Field,
  interfund_transfer_to: z.string().nullable(),
  details: z.array(Detail).describe('科目と足さない'),
})
export const Kou = z.strictObject({
  ...subjectCommon,
  moku: z.array(Moku).describe('目の無い項は空'),
  details: z.array(Detail).describe('科目と足さない'),
})
export const Kan = z.strictObject({ ...subjectCommon, kou: z.array(Kou) })

export const Expenditure = z.strictObject({
  expenditure_id: z.string(),
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear,
  document_kind: DocumentKind,
  amendment_number: z.int().nullable().describe('補正予算の号数（未収録）'),
  account: Account,
  origins: z.array(ExpenditureOrigin).min(1).describe('値を取った予算書・決算書。分冊は冊ごと'),
  kan: z.array(Kan),
})
export type Expenditure = z.infer<typeof Expenditure>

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
