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

export async function subjectScopes(ctx: Ctx, subjectIds: string[]): Promise<Record<string, SubjectScope>> {
  if (!subjectIds.length) return {}
  const { results } = await ctx.db
    .prepare(
      `SELECT s."subject_id", e."jurisdiction_code", j."name" AS "jurisdiction_name", e."fiscal_year", e."document_kind", e."account_name" ` +
        `FROM expenditure_subject s JOIN expenditure e ON e."expenditure_id" = s."expenditure_id" ` +
        `LEFT JOIN ${JURISDICTION_TABLE} j ON j."jurisdiction_code" = e."jurisdiction_code" WHERE s."subject_id" IN (SELECT value FROM json_each(?))`
    )
    .bind(JSON.stringify([...new Set(subjectIds)]))
    .all<SubjectScope & { subject_id: string }>()
  return Object.fromEntries(results.map(({ subject_id, ...scope }) => [subject_id, scope]))
}
