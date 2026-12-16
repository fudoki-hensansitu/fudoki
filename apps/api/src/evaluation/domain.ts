import { z } from 'zod'
import { DIRECTION_CODES, GRADES } from '../shared/domain'

export const Grade = z.enum(GRADES)
export const DirectionCode = z.enum(DIRECTION_CODES)

export const DIRECTION_GRADES: Record<z.infer<typeof DirectionCode>, z.infer<typeof Grade>> = {
  new: 'A',
  expand: 'A',
  keep: 'B',
  statutory: 'B',
  as_planned: 'B',
  improve: 'C',
  resize: 'C',
  reduce: 'C',
  merge: 'D',
  complete: 'D',
  end: 'D',
  consider_end: 'D',
}

export const Outlook = z
  .strictObject({
    code: DirectionCode.describe('今後の方向性の区分（direction_code）'),
    grade: Grade.describe('区分を4つにまとめたもの（A 広げる・B 続ける・C 見直す・D 終える）'),
  })
  .nullable()
  .describe('今後の方向性の区分と、それを4つにまとめた区分（風土記の判断）。区分が当たらないシートは空')

export function outlookOf(code: string | null): z.infer<typeof Outlook> {
  const grade = code ? DIRECTION_GRADES[code as z.infer<typeof DirectionCode>] : undefined
  return grade ? { code: code as z.infer<typeof DirectionCode>, grade } : null
}
