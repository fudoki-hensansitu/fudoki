import { z } from 'zod'
import { MAX_TEXT_LENGTH } from '../shared/domain'

export { Breakdown, CofogStatus, SubjectLevel } from '../shared/domain'

export const MAX_EXPENDITURE_PAGE_SIZE = 1000
export const DEFAULT_EXPENDITURE_PAGE_SIZE = 100

export const AccountName = z.string().min(1).max(MAX_TEXT_LENGTH).regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません').optional().describe('会計の名前（例: 一般会計）。完全一致。')

export { Id } from '../shared/domain'

export const InterfundTransfer = z
  .strictObject({ to: z.string().nullable().describe('受け手の会計の種類（account_kind と同じ値）。出典から特定できなければ null。') })
  .meta({ id: 'InterfundTransfer', description: '他の会計への繰出し。同じ自治体の会計を足すと二重に数える。' })

export const Cofog = z
  .discriminatedUnion('status', [
    z.strictObject({ status: z.enum(['assigned', 'tentative']), code: z.string().describe('COFOG の分類コード（例: 10.4）') }),
    z.strictObject({ status: z.enum(['unclassifiable', 'out_of_scope']) }),
  ])
  .meta({ id: 'Cofog', description: '目の COFOG の割り当て（風土記の判断）。assigned 割り当て済み・tentative 暫定は code を持つ。unclassifiable 分類できない・out_of_scope 対象外。' })

export const DetailBreakdown = z
  .discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('setsu'), expenditure_setsu_id: z.string().nullable().describe('法定の節の ID。節の名前から決まらなければ null。') }),
    z.strictObject({ kind: z.literal('project') }),
    z.strictObject({ kind: z.literal('other') }),
  ])
  .meta({ id: 'DetailBreakdown', description: '内訳の行の種類（風土記の判断）。setsu 節・project 事業・other その他。事業の下の節は setsu。科目の直下（depth = 1）の同じ種類の行だけを足す。' })
