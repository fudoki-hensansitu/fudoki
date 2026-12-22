import { z } from 'zod'
import { DocumentKind, exclusiveUnion, FiscalOrigin, FiscalYear, IntLiteral, Location, nameOf, nameOrNull, ResourceName, Yen } from '../shared/domain'
import { Cofog, DetailBreakdown, InterfundTransfer } from './domain'
import { described, DETAIL_LEAF, pathExprs, ROOT_COLUMNS, searchView, type ColumnSpec } from '../shared/repository/columns'
import type { LocatedRow, RootRow, Tree } from '../shared/repository/tree'

export const ExpenditureName = ResourceName('expenditure', '歳出の name。自治体は jurisdictions/ の後ろ')
export const ExpenditureSubjectName = ResourceName('expenditure_subject', '歳出の科目の name。歳出は親の name')
export const ExpenditureDetailName = ResourceName('expenditure_detail', '歳出の内訳の name。歳出は親の name')

const root = {
  fiscal_year: FiscalYear,
  document_kind: DocumentKind,
  account_name: z.string().describe('出典の会計名'),
  account_kind: z.string().describe('自治体をまたいで揃えた会計の種類'),
}

export const Expenditure = z
  .strictObject({
    name: ExpenditureName,
    ...root,
    total_yen: Yen.describe('総額。款の金額の和（会計の合計）。'),
    origins: z.array(FiscalOrigin).describe('この資料・会計の出典'),
  })
  .meta({ id: 'Expenditure', description: '歳出。自治体・年度・資料区分・会計ごとの1つ。科目は list_expenditure_subjects で引く。' })
export type Expenditure = z.infer<typeof Expenditure>

const line = {
  ...described('expenditure_detail', { node_key: z.string() }),
  ...described('expenditure_detail', { code: z.string().nullable() }),
  display_name: described('expenditure_detail', { name: z.string() }).name,
  is_leaf: z.boolean(),
  interfund_transfer: InterfundTransfer.nullable().describe('他の会計への繰出しなら値がある。'),
  origin_id: z.string().describe('印字された出典（Expenditure.origins の origin_id）'),
  location: Location,
}

const { is_leaf: _, ...lineWithoutLeaf } = line

const subject = {
  name: ExpenditureSubjectName,
  ...lineWithoutLeaf,
  amount_yen: Yen.describe('資料区分の額。決算は支出済額、当初予算は予算額。'),
}

const LEAF = '子の科目を持たないか（目と、目の無い項・款）。同じ資料の is_leaf の科目の和が総額。'
const parent = ExpenditureSubjectName.describe('親の科目の name')

const Kan = z.strictObject({ level: z.literal('kan'), ...subject, is_leaf: z.boolean().describe(`${LEAF}項の無い款だけが true。`), parent_subject: z.null() })
const Kou = z.strictObject({ level: z.literal('kou'), ...subject, is_leaf: z.boolean().describe(`${LEAF}目の無い項だけが true。`), parent_subject: parent })
const Moku = z.strictObject({ level: z.literal('moku'), ...subject, is_leaf: z.literal(true).describe(`${LEAF}目は必ず末端。`), parent_subject: parent })

export const ExpenditureSubject = z
  .discriminatedUnion('level', [Kan, Kou, Moku])
  .meta({ id: 'ExpenditureSubject', description: '歳出の科目。level が kan 款・kou 項・moku 目。name の親が歳出で、自治体・年度・資料区分・会計は歳出が、所属する款・項は parent_subject の科目が持つ。' })
export type ExpenditureSubject = z.infer<typeof ExpenditureSubject>

export const ExpenditureSubjectWithCofog = z.discriminatedUnion('level', [Kan, Kou, Moku.extend({ cofog: Cofog })])
export type ExpenditureSubjectWithCofog = z.infer<typeof ExpenditureSubjectWithCofog>

const detail = {
  name: ExpenditureDetailName,
  subject: ExpenditureSubjectName.describe('内訳が載る科目の name'),
  ...line,
  breakdown: DetailBreakdown,
  ...described('expenditure_detail', { source_heading: z.string(), node_kind: z.string(), department: z.string().nullable() }),
  amount_yen: Yen.nullable().describe('資料区分の額。金額が印字されていなければ null。'),
  is_leaf: z.boolean().describe('子の内訳を持たないか'),
}

export const ExpenditureDetail = exclusiveUnion(
  'ExpenditureDetail',
  [
    z.strictObject({
      depth: IntLiteral(1).describe('内訳の深さ。1 が科目の直下。'),
      ...detail,
      parent_detail: z.null(),
      is_subject_remainder: z.boolean().describe('子の科目を持つ科目の直下で、子の科目と並んで科目の額の一部になる枝か。'),
    }),
    z.strictObject({ depth: z.int().min(2).describe('内訳の深さ。2 以上は内訳の内訳。'), ...detail, parent_detail: ExpenditureDetailName.describe('親の内訳の name') }),
  ],
  '歳出の内訳（科目の下の事業・節など）。depth が 1 なら科目の直下。同じ科目・同じ分け方の depth 1 の和が科目の額。name の親が歳出で、款・項・目は subject の科目から辿る。'
)
export type ExpenditureDetail = z.infer<typeof ExpenditureDetail>

export const toExpenditure = ({ expenditure_id, jurisdiction_code, ...r }: RootRow): Expenditure =>
  ({ name: nameOf('expenditure', String(jurisdiction_code), String(expenditure_id)), ...r }) as unknown as Expenditure

const jeOf = (r: LocatedRow) => [r.jurisdiction_code as string, r.expenditure_id as string] as const

const lineOf = (r: LocatedRow) => ({
  node_key: r.node_key,
  code: r.code,
  display_name: r.display_name,
  amount_yen: r.amount_yen,
  is_leaf: r.is_leaf,
  interfund_transfer: r.is_interfund_transfer ? { to: r.interfund_transfer_to } : null,
  origin_id: r.origin_id,
  location: r.location,
})

export function toSubject(r: LocatedRow): ExpenditureSubject {
  const [j, e] = jeOf(r)
  const base = { name: nameOf('expenditure_subject', j, e, r.subject_id as string), ...lineOf(r) }
  const parent_subject = nameOrNull('expenditure_subject', j, e, r.parent_subject_id as string | null)
  if (r.level === 'kan') return { level: 'kan', ...base, parent_subject: null } as ExpenditureSubject
  if (r.level === 'kou') return { level: 'kou', ...base, parent_subject } as ExpenditureSubject
  return { level: 'moku', ...base, parent_subject } as ExpenditureSubject
}

export function toSubjectWithCofog(r: LocatedRow): ExpenditureSubjectWithCofog {
  const s = toSubject(r)
  if (s.level !== 'moku') return s
  const cofog = r.cofog_status === 'assigned' || r.cofog_status === 'tentative' ? { status: r.cofog_status, code: r.cofog_code } : { status: r.cofog_status }
  return { ...s, cofog } as ExpenditureSubjectWithCofog
}

export function toDetail(r: LocatedRow): ExpenditureDetail {
  const breakdown = r.breakdown === 'setsu' ? { kind: 'setsu', expenditure_setsu_id: r.expenditure_setsu_id } : { kind: r.breakdown }
  const [j, e] = jeOf(r)
  const base = {
    name: nameOf('expenditure_detail', j, e, r.detail_id as string),
    subject: nameOf('expenditure_subject', j, e, r.subject_id as string),
    ...lineOf(r),
    breakdown,
    source_heading: r.source_heading,
    node_kind: r.node_kind,
    department: r.department,
  }
  return (r.depth === 1
    ? { depth: 1, ...base, parent_detail: null, is_subject_remainder: r.is_subject_remainder }
    : { depth: r.depth, ...base, parent_detail: nameOf('expenditure_detail', j, e, r.parent_detail_id as string) }) as ExpenditureDetail
}

const SUBJECT_LEAF: ColumnSpec = {
  name: 'is_leaf',
  type: 'boolean',
  nullable: false,
  description:
    '科目の子を持たないか（目と、目の無い項）。同じ資料の is_leaf の行の和が歳出の総額。例外は神戸市の2025年度一般会計で、170,000円足りない（内訳の表の is_subject_remainder を見る）。',
}
const SUBJECT_REMAINDER: ColumnSpec = {
  name: 'is_subject_remainder',
  type: 'boolean',
  nullable: false,
  description:
    '末端でない科目（目を持つ項など）の直下の枝の根か。子の科目と並んで科目の額の一部を構成する（神戸市の福祉局の冊が目を立てずに印字した項の分）。神戸市の2025年度一般会計は、科目の is_leaf の和にこの行を足しても款の和に 38,000円足りない（冊をまたいで足せない節がノードに無い）。depth = 1 の和の規則の外。',
}

const rootAndPath = (subject: 'x' | 's') =>
  `JOIN expenditure e ON e."expenditure_id" = x."expenditure_id" ` +
  `LEFT JOIN expenditure_subject p ON p."subject_id" = ${subject}."parent_subject_id" LEFT JOIN expenditure_subject g ON g."subject_id" = p."parent_subject_id"`

export const SUBJECT_TABLE = searchView(
  'subjects',
  'expenditure_subject',
  ['subject_id', 'node_key', 'parent_subject_id', 'expenditure_id', ...ROOT_COLUMNS, 'level', 'code', 'display_name',
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name', 'amount_yen', 'is_leaf',
    'cofog_status', 'cofog_code', 'is_interfund_transfer', 'interfund_transfer_to', 'origin_id'],
  {
    ...pathExprs('x'),
    is_leaf: `NOT EXISTS (SELECT 1 FROM expenditure_subject c WHERE c."parent_subject_id" = x."subject_id")`,
  },
  `expenditure_subject x ${rootAndPath('x')}`,
  { is_leaf: SUBJECT_LEAF },
  'expenditure'
)

export const DETAIL_TABLE = searchView(
  'details',
  'expenditure_detail',
  ['detail_id', 'node_key', 'parent_detail_id', 'subject_id', 'expenditure_id', ...ROOT_COLUMNS,
    'kan_code', 'kan_name', 'kou_code', 'kou_name', 'moku_code', 'moku_name',
    'breakdown', 'source_heading', 'node_kind', 'depth', 'code', 'display_name', 'department', 'amount_yen', 'is_leaf', 'is_subject_remainder',
    'expenditure_setsu_id', 'is_interfund_transfer', 'interfund_transfer_to', 'origin_id'],
  {
    ...pathExprs('s'),
    is_leaf: `NOT EXISTS (SELECT 1 FROM expenditure_detail c WHERE c."parent_detail_id" = x."detail_id")`,
    is_subject_remainder: `x."depth" = 1 AND EXISTS (SELECT 1 FROM expenditure_subject c WHERE c."parent_subject_id" = x."subject_id")`,
  },
  `expenditure_detail x JOIN expenditure_subject s ON s."subject_id" = x."subject_id" ${rootAndPath('s')}`,
  { is_leaf: DETAIL_LEAF, is_subject_remainder: SUBJECT_REMAINDER },
  'expenditure'
)

const LOCATION_TABLE = 'expenditure_location'

const order = (...columns: string[]) => columns.flatMap((c) => [`CAST("${c}" AS INTEGER)`, `"${c}"`]).join(', ')

export const EXPENDITURE: Tree = {
  what: '歳出',
  root: { table: 'expenditure', id: 'expenditure_id', originLink: 'expenditure_origin_link' },
  subjects: SUBJECT_TABLE,
  details: DETAIL_TABLE,
  location: `(SELECT *, "kind" AS "format" FROM ${LOCATION_TABLE})`,
  subjectOrder: `${order('kan_code', 'kou_code', 'moku_code')}, "subject_id"`,
  detailOrder: `"subject_id", "breakdown", "depth", ${order('code')}, "detail_id"`,
}

