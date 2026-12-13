import { defineHandler } from 'void'
import { placeOf, toField } from '../../../_loader'

export const loader = defineHandler<never>((c) => toField(c, placeOf(c), c.req.param('field') ?? ''))
