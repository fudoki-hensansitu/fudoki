import { z } from 'zod'
import { Breakdown, CofogStatus, DocumentKind, Id, FiscalOrigin, FiscalYear, JurisdictionCode, Location, MAX_TEXT_LENGTH, Printed, Yen } from '../shared/domain'
import { described } from '../shared/repository/columns'
import type { LocatedRow, RootRow } from '../shared/repository/tree'

export { Breakdown, CofogStatus, SubjectLevel } from '../shared/domain'

export const MAX_EXPENDITURE_PAGE_SIZE = 1000
export const DEFAULT_EXPENDITURE_PAGE_SIZE = 100

export const AccountName = z.string().min(1).max(MAX_TEXT_LENGTH).regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません').optional().describe('会計の名前（例: 一般会計）。完全一致。')

export { Id } from '../shared/domain'

const root = {
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear,
  document_kind: DocumentKind,
  account_name: z.string().describe('出典の会計名'),
  account_kind: z.string().describe('自治体をまたいで揃えた会計の種類'),
}

export const Expenditure = z
  .strictObject({
    expenditure_id: Id('歳出の ID'),
    ...root,
    total_yen: Yen.describe('総額。款の金額の和（会計の合計）。'),
    origins: z.array(FiscalOrigin).describe('この資料・会計の出典'),
  })
  .meta({ id: 'Expenditure', description: '歳出。自治体・年度・資料区分・会計ごとの1つ。科目は list_expenditure_subjects で引く。' })
export type Expenditure = z.infer<typeof Expenditure>

export const InterfundTransfer = z
  .strictObject({ to: z.string().nullable().describe('受け手の会計の種類（account_kind と同じ値）。出典から特定できなければ null。') })
  .meta({ id: 'InterfundTransfer', description: '他の会計への繰出し。同じ自治体の会計を足すと二重に数える。' })

const line = {
  ...described('expenditure_detail', { node_key: z.string() }),
  expenditure_id: Id('歳出の ID'),
  ...root,
  ...described('expenditure_detail', { code: z.string().nullable(), name: z.string() }),
  is_leaf: z.boolean(),
  interfund_transfer: InterfundTransfer.nullable().describe('他の会計への繰出しなら値がある。'),
  origin_id: z.string().describe('印字された出典（Expenditure.origins の origin_id）'),
  location: Location,
}

const subject = {
  subject_id: Id('科目の ID'),
  ...line,
  amount_yen: Yen.describe('資料区分の額。決算は支出済額、当初予算は予算額。'),
  is_leaf: z.boolean().describe('子の科目を持たないか（目と、目の無い項）。同じ資料の is_leaf の科目の和が総額。'),
}

const parent = Id('親の科目の ID')

export const Cofog = z
  .discriminatedUnion('status', [
    z.strictObject({ status: z.enum(['assigned', 'tentative']), code: z.string().describe('COFOG の分類コード（例: 10.4）') }),
    z.strictObject({ status: z.enum(['unclassifiable', 'out_of_scope']) }),
  ])
  .meta({ id: 'Cofog', description: '目の COFOG の割り当て（風土記の判断）。assigned 割り当て済み・tentative 暫定は code を持つ。unclassifiable 分類できない・out_of_scope 対象外。' })

export const ExpenditureSubject = z
  .discriminatedUnion('level', [
    z.strictObject({ level: z.literal('kan'), ...subject, parent_subject_id: z.null() }),
    z.strictObject({ level: z.literal('kou'), ...subject, parent_subject_id: parent, kan: Printed }),
    z.strictObject({ level: z.literal('moku'), ...subject, parent_subject_id: parent, kan: Printed, kou: Printed.nullable().describe('款の直下の目なら null'), cofog: Cofog }),
  ])
  .meta({ id: 'ExpenditureSubject', description: '歳出の科目。level が kan 款・kou 項・moku 目。kan・kou は所属する款・項の印字。' })
export type ExpenditureSubject = z.infer<typeof ExpenditureSubject>

export const DetailBreakdown = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('setsu'), expenditure_setsu_id: z.string().nullable().describe('法定の節の ID。節の名前から決まらなければ null。') }),
    z.strictObject({ kind: z.literal('project') }),
    z.strictObject({ kind: z.literal('other') }),
  ])
  .meta({ id: 'DetailBreakdown', description: '内訳の分け方（風土記の判断）。setsu 節・project 事業・other その他。分け方の違う内訳を足さない。' })

const detail = {
  detail_id: Id('内訳の ID'),
  subject_id: Id('内訳が属する科目の ID'),
  ...line,
  kan: Printed,
  kou: Printed.nullable(),
  moku: Printed.nullable().describe('目の無い項の内訳なら null'),
  breakdown: DetailBreakdown,
  ...described('expenditure_detail', { source_heading: z.string(), node_kind: z.string(), department: z.string().nullable() }),
  amount_yen: Yen.nullable().describe('資料区分の額。金額が印字されていなければ null。'),
  is_leaf: z.boolean().describe('子の内訳を持たないか'),
}

export const ExpenditureDetail = z
  .union([
    z.strictObject({
      depth: z.literal(1),
      ...detail,
      parent_detail_id: z.null(),
      is_subject_remainder: z.boolean().describe('子の科目を持つ科目の直下で、子の科目と並んで科目の額の一部になる枝か。'),
    }),
    z.strictObject({ depth: z.int().min(2), ...detail, parent_detail_id: Id('親の内訳の ID') }),
  ])
  .meta({ id: 'ExpenditureDetail', description: '歳出の内訳（科目の下の事業・節など）。depth が 1 なら科目の直下。同じ科目・同じ分け方の depth 1 の和が科目の額。' })
export type ExpenditureDetail = z.infer<typeof ExpenditureDetail>

export const toExpenditure = (r: RootRow): Expenditure => r as unknown as Expenditure

const printed = (code: unknown, name: unknown) => (name === null ? null : { code: code as string | null, name: name as string })

const lineOf = (r: LocatedRow) => ({
  node_key: r.node_key,
  expenditure_id: r.expenditure_id,
  jurisdiction_code: r.jurisdiction_code,
  fiscal_year: r.fiscal_year,
  document_kind: r.document_kind,
  account_name: r.account_name,
  account_kind: r.account_kind,
  code: r.code,
  name: r.name,
  amount_yen: r.amount_yen,
  is_leaf: r.is_leaf,
  interfund_transfer: r.is_interfund_transfer ? { to: r.interfund_transfer_to } : null,
  origin_id: r.origin_id,
  location: r.location,
})

export function toSubject(r: LocatedRow): ExpenditureSubject {
  const base = { subject_id: r.subject_id, ...lineOf(r) }
  const kan = printed(r.kan_code, r.kan_name)!
  if (r.level === 'kan') return { level: 'kan', ...base, parent_subject_id: null } as ExpenditureSubject
  if (r.level === 'kou') return { level: 'kou', ...base, parent_subject_id: r.parent_subject_id, kan } as ExpenditureSubject
  const cofog = r.cofog_status === 'assigned' || r.cofog_status === 'tentative' ? { status: r.cofog_status, code: r.cofog_code } : { status: r.cofog_status }
  return { level: 'moku', ...base, parent_subject_id: r.parent_subject_id, kan, kou: printed(r.kou_code, r.kou_name), cofog } as ExpenditureSubject
}

export function toDetail(r: LocatedRow): ExpenditureDetail {
  const breakdown = r.breakdown === 'setsu' ? { kind: 'setsu', expenditure_setsu_id: r.expenditure_setsu_id } : { kind: r.breakdown }
  const base = {
    detail_id: r.detail_id,
    subject_id: r.subject_id,
    ...lineOf(r),
    kan: printed(r.kan_code, r.kan_name)!,
    kou: printed(r.kou_code, r.kou_name),
    moku: printed(r.moku_code, r.moku_name),
    breakdown,
    source_heading: r.source_heading,
    node_kind: r.node_kind,
    department: r.department,
  }
  return (r.depth === 1
    ? { depth: 1, ...base, parent_detail_id: null, is_subject_remainder: r.is_subject_remainder }
    : { depth: r.depth, ...base, parent_detail_id: r.parent_detail_id }) as ExpenditureDetail
}

