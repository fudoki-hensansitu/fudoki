import { z } from 'zod'
import { described } from './columns'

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
  .meta({ id: 'LegacyOriginRow' })
export type OriginRow = z.infer<typeof OriginRow>
