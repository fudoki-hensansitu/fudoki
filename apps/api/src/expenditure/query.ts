import { jurisdictionParentOrAny, JURISDICTION_TABLE } from '../jurisdiction/repository'
import type { Ctx } from '../shared/repository/db'
import { listRoots, type RootQuery } from '../shared/repository/tree'
import { EXPENDITURE } from './repository'

export const listExpenditureRoots = (ctx: Ctx, input: RootQuery) => listRoots(ctx, EXPENDITURE, input, jurisdictionParentOrAny(ctx, input.jurisdiction_code))

export interface SubjectScope {
  jurisdiction_code: string
  jurisdiction_name: string | null
  fiscal_year: number
  document_kind: string
  account_name: string
}

export async function expenditureScopes(ctx: Ctx, expenditureIds: string[]): Promise<Record<string, SubjectScope>> {
  if (!expenditureIds.length) return {}
  const { results } = await ctx.db
    .prepare(
      `SELECT e."expenditure_id", e."jurisdiction_code", j."name" AS "jurisdiction_name", e."fiscal_year", e."document_kind", e."account_name" ` +
        `FROM expenditure e LEFT JOIN ${JURISDICTION_TABLE} j ON j."jurisdiction_code" = e."jurisdiction_code" WHERE e."expenditure_id" IN (SELECT value FROM json_each(?))`
    )
    .bind(JSON.stringify([...new Set(expenditureIds)]))
    .all<SubjectScope & { expenditure_id: string }>()
  return Object.fromEntries(results.map(({ expenditure_id, ...scope }) => [expenditure_id, scope]))
}
