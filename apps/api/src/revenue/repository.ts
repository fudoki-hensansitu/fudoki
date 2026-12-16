import { z } from 'zod'
import { DocumentKind, exclusiveUnion, FiscalOrigin, Id, FiscalYear, IntLiteral, JurisdictionCode, PdfLocation, Printed, PrintedOrNull, RevenueCategory, Yen } from '../shared/domain'
import { described, DETAIL_LEAF, pathExprs, ROOT_COLUMNS, searchView, SYNCED_TABLES, type ColumnSpec } from '../shared/repository/columns'
import type { LocatedRow, RootRow, Tree } from '../shared/repository/tree'

const root = {
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear,
  document_kind: DocumentKind,
  account_name: z.string().describe('出典の会計名'),
  account_kind: z.string().describe('自治体をまたいで揃えた会計の種類'),
}

export const Revenue = z
  .strictObject({
    revenue_id: Id('歳入の ID'),
    ...root,
    total_yen: Yen.describe('総額。款の金額の和（会計の合計）。'),
    origins: z.array(FiscalOrigin).describe('この資料・会計の出典'),
  })
  .meta({ id: 'Revenue', description: '歳入。自治体・年度・資料区分・会計ごとの1つ。科目は list_revenue_subjects で引く。' })
export type Revenue = z.infer<typeof Revenue>

const line = {
  ...described('revenue_detail', { node_key: z.string() }),
  revenue_id: Id('歳入の ID'),
  ...root,
  ...described('revenue_detail', { code: z.string().nullable(), name: z.string() }),
  origin_id: z.string().describe('印字された出典（Revenue.origins の origin_id）'),
  location: PdfLocation,
}

const subject = {
  subject_id: Id('科目の ID'),
  ...line,
  amount_yen: Yen.describe('資料区分の額。決算は収入済額、当初予算は予算額。'),
}

const LEAF = '子の科目を持たないか（目と、目の無い項・款）。同じ資料の is_leaf の科目の和が総額。'
const isLeaf = z.boolean().describe(LEAF)

const parent = Id('親の科目の ID')
const category = RevenueCategory.nullable().describe('所属する款の歳入の区分（風土記の判断）。市区町村の一般会計の款だけに付く。')

export const RevenueSubject = z
  .discriminatedUnion('level', [
    z.strictObject({ level: z.literal('kan'), ...subject, is_leaf: isLeaf, parent_subject_id: z.null(), category }),
    z.strictObject({ level: z.literal('kou'), ...subject, is_leaf: isLeaf, parent_subject_id: parent, kan: Printed, category }),
    z.strictObject({ level: z.literal('moku'), ...subject, is_leaf: z.literal(true).describe(`${LEAF}目は必ず末端。`), parent_subject_id: parent, kan: Printed, kou: PrintedOrNull.describe('款の直下の目なら null'), category }),
  ])
  .meta({ id: 'RevenueSubject', description: '歳入の科目。level が kan 款・kou 項・moku 目。kan・kou は所属する款・項の印字。' })
export type RevenueSubject = z.infer<typeof RevenueSubject>

const detail = {
  detail_id: Id('内訳の ID'),
  subject_id: Id('内訳が属する科目の ID'),
  ...line,
  kan: Printed,
  kou: PrintedOrNull,
  moku: PrintedOrNull.describe('目の無い科目の内訳なら null'),
  ...described('revenue_detail', { source_heading: z.string(), node_kind: z.string() }),
  amount_yen: Yen.nullable().describe('資料区分の額。金額が印字されていなければ null。'),
  is_leaf: z.boolean().describe('子の内訳を持たないか'),
}

export const RevenueDetail = exclusiveUnion(
  'RevenueDetail',
  [
    z.strictObject({ depth: IntLiteral(1).describe('内訳の深さ。1 が科目の直下。'), ...detail, parent_detail_id: z.null() }),
    z.strictObject({ depth: z.int().min(2).describe('内訳の深さ。2 以上は内訳の内訳。'), ...detail, parent_detail_id: Id('親の内訳の ID') }),
  ],
  '歳入の内訳（科目の下の節と、その下の印字）。歳入の節は収入の種類で、歳出の節とは別。depth 1 の和が科目の額。'
)
export type RevenueDetail = z.infer<typeof RevenueDetail>

export const toRevenue = (r: RootRow): Revenue => r as unknown as Revenue

const printed = (code: unknown, name: unknown) => (name === null ? null : { code: code as string | null, name: name as string })

const lineOf = (r: LocatedRow) => ({
  node_key: r.node_key,
  revenue_id: r.revenue_id,
  jurisdiction_code: r.jurisdiction_code,
  fiscal_year: r.fiscal_year,
  document_kind: r.document_kind,
  account_name: r.account_name,
  account_kind: r.account_kind,
  code: r.code,
  name: r.name,
  amount_yen: r.amount_yen,
  is_leaf: r.is_leaf,
  origin_id: r.origin_id,
  location: r.location,
})

export function toRevenueSubject(r: LocatedRow): RevenueSubject {
  const base = { subject_id: r.subject_id, ...lineOf(r), category: r.category }
  const kan = printed(r.kan_code, r.kan_name)!
  if (r.level === 'kan') return { level: 'kan', ...base, parent_subject_id: null } as RevenueSubject
  if (r.level === 'kou') return { level: 'kou', ...base, parent_subject_id: r.parent_subject_id, kan } as RevenueSubject
  return { level: 'moku', ...base, parent_subject_id: r.parent_subject_id, kan, kou: printed(r.kou_code, r.kou_name) } as RevenueSubject
}

export function toRevenueDetail(r: LocatedRow): RevenueDetail {
  const base = {
    detail_id: r.detail_id,
    subject_id: r.subject_id,
    ...lineOf(r),
    kan: printed(r.kan_code, r.kan_name)!,
    kou: printed(r.kou_code, r.kou_name),
    moku: printed(r.moku_code, r.moku_name),
    source_heading: r.source_heading,
    node_kind: r.node_kind,
  }
  return (r.depth === 1 ? { depth: 1, ...base, parent_detail_id: null } : { depth: r.depth, ...base, parent_detail_id: r.parent_detail_id }) as RevenueDetail
}

const REVENUE_LEAF: ColumnSpec = {
  name: 'is_leaf',
  type: 'boolean',
  nullable: false,
  description: '科目の子を持たないか（目と、目の無い項・款）。同じ資料の is_leaf の行の和が歳入の総額。',
}
const REVENUE_CATEGORY: ColumnSpec = {
  ...SYNCED_TABLES['fiscal_revenue_category']!.columns.find((c) => c.name === 'category')!,
  nullable: true,
  description:
    '所属する款の歳入の区分（風土記の判断。款の名前で fiscal_revenue_category を引く）。local_tax まちの税・general_grant 国・都道府県から配られるお金・specific_grant 国・都道府県の支出金・borrowing 借入れ・other その他。辞書に無い款（一般会計以外・都道府県など）は NULL。',
}
const revenuePath = pathExprs('x')

const isMunicipalGeneralAccount = `e."account_kind" = '一般会計' AND substr(e."jurisdiction_code", 3, 3) <> '000'`

export const REVENUE_SUBJECT_TABLE = searchView(
  'revenue_subjects',
  'revenue_subject',
  ['subject_id', 'node_key', 'parent_subject_id', 'revenue_id', ...ROOT_COLUMNS, 'level', 'code', 'name',
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name', 'amount_yen', 'is_leaf', 'category', 'origin_id'],
  {
    ...revenuePath,
    is_leaf: `NOT EXISTS (SELECT 1 FROM revenue_subject c WHERE c."parent_subject_id" = x."subject_id")`,
    category: `(SELECT k."category" FROM fiscal_revenue_category k WHERE k."kan_name" = ${revenuePath.kan_name} ` +
      `AND ${isMunicipalGeneralAccount})`,
  },
  `revenue_subject x JOIN revenue e ON e."revenue_id" = x."revenue_id" ` +
    `LEFT JOIN revenue_subject p ON p."subject_id" = x."parent_subject_id" LEFT JOIN revenue_subject g ON g."subject_id" = p."parent_subject_id"`,
  { is_leaf: REVENUE_LEAF, category: REVENUE_CATEGORY },
  'revenue'
)
export const REVENUE_DETAIL_TABLE = searchView(
  'revenue_details',
  'revenue_detail',
  ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'revenue_id', ...ROOT_COLUMNS,
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name',
    'source_heading', 'node_kind', 'depth', 'code', 'name', 'amount_yen', 'is_leaf', 'origin_id'],
  {
    ...pathExprs('s'),
    is_leaf: `NOT EXISTS (SELECT 1 FROM revenue_detail c WHERE c."parent_detail_id" = x."detail_id")`,
  },
  `revenue_detail x JOIN revenue_subject s ON s."subject_id" = x."subject_id" JOIN revenue e ON e."revenue_id" = x."revenue_id" ` +
    `LEFT JOIN revenue_subject p ON p."subject_id" = s."parent_subject_id" LEFT JOIN revenue_subject g ON g."subject_id" = p."parent_subject_id"`,
  { is_leaf: DETAIL_LEAF },
  'revenue'
)
const REVENUE_LOCATION_TABLE = 'revenue_location'

const order = (...columns: string[]) => columns.flatMap((c) => [`CAST("${c}" AS INTEGER)`, `"${c}"`]).join(', ')

export const REVENUE: Tree = {
  what: '歳入',
  root: { table: 'revenue', id: 'revenue_id', originLink: 'revenue_origin_link' },
  subjectTable: 'revenue_subject',
  subjects: REVENUE_SUBJECT_TABLE,
  details: REVENUE_DETAIL_TABLE,
  location: `(SELECT *, 'pdf' AS "format", NULL AS "source_line", NULL AS "amount_source_line" FROM ${REVENUE_LOCATION_TABLE})`,
  subjectOrder: `${order('kan_code', 'kou_code', 'moku_code')}, "subject_id"`,
  detailOrder: `"depth", ${order('code')}, "detail_id"`,
}
