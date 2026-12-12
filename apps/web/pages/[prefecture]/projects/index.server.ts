import { defineHandler } from 'void'
import { toLatest, townPlace } from '../_loader'

export const loader = defineHandler<never>((c) => toLatest(c, townPlace(c), 'projects'))
