import { defineHandler } from 'void'
import { placeOf, toYear } from '../_loader'

export const loader = defineHandler<never>((c) => toYear(c, placeOf(c)))
