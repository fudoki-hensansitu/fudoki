import { jurisdictionParentOrAny } from '../jurisdiction/repository'
import type { Ctx } from '../shared/repository/db'
import { listRoots, type RootQuery } from '../shared/repository/tree'
import { EXPENDITURE } from './repository'

export const listExpenditureRoots = (ctx: Ctx, input: RootQuery) => listRoots(ctx, EXPENDITURE, input, jurisdictionParentOrAny(ctx, input.jurisdiction_code))
