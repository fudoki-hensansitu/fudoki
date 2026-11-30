// 歳出・歳入の出典の表（fiscal_origin）の行。歳出と歳入の検索・行の取得が同じ行を返す。
import { z } from 'zod'
import { described } from './columns'

// meta の id を付けると、JSON Schema では $defs に一度だけ出て $ref で参照される（tools/list と OpenAPI が小さくなる）。
export const OriginRow = z
  .strictObject(
    described('fiscal_origin', {
      origin_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      document_kind: z.string(),
      amendment_number: z.int().nullable(),
      title: z.string(),
      url: z.string(),
      format: z.string(),
      sha256: z.string(),
    })
  )
  .meta({ id: 'ExpenditureOriginRow', description: '出典（資料名・URL・SHA-256）。予算書・決算書の1冊。' })
export type OriginRow = z.infer<typeof OriginRow>
