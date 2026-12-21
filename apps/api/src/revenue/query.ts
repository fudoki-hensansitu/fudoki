import { jurisdictionParentOrAny } from '../jurisdiction/repository'
import type { Ctx } from '../shared/repository/db'
import { listRoots, type RootQuery } from '../shared/repository/tree'
import { REVENUE } from './repository'

export const listRevenueRoots = (ctx: Ctx, input: RootQuery) => listRoots(ctx, REVENUE, input, jurisdictionParentOrAny(ctx, input.jurisdiction_code))
