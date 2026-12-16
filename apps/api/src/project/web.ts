import { z } from 'zod'
import type { Ctx, Tool } from '../shared/usecase'
import { getProject, ProjectRow, ProjectYearRow, searchProjects } from './query'
import { ProjectSearchInput, projectTools } from './usecase'

export const LegacyProjectOutput = z.strictObject({ project: ProjectRow, years: z.array(ProjectYearRow) })
export const LegacyProjectSearchOutput = z.strictObject({ project_years: z.array(ProjectYearRow), projects: z.array(ProjectRow), next_page_token: z.string().nullable() })

export const projectWebOps = {
  get: {
    ...projectTools.get,
    output: LegacyProjectOutput,
    run: (ctx: Ctx, input: { project_id: string }) => getProject(ctx, input),
  },
  search: {
    ...projectTools.search,
    name: 'search_projects',
    output: LegacyProjectSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof ProjectSearchInput>) => searchProjects(ctx, input),
  },
} satisfies Record<string, Tool>
