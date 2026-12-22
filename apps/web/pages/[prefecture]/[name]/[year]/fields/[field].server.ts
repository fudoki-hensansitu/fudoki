import { defineHandler } from 'void'
import { placeOf, toProjects } from '../../../_loader'

export const loader = defineHandler<never>((c) => toProjects(c, placeOf(c)))
