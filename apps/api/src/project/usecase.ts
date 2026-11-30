// 事業の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { MAX_BINDS, MAX_LIST, MAX_YEARS, RowId } from '../shared/domain'
import { PROJECT_YEAR_SEARCH } from '../shared/repository/columns'
import { nextPageToken, yearSearchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { MAX_CHILDREN } from './domain'
import { getProject, ProjectRow, ProjectYearRow, searchProjects } from './repository'

export const ProjectId = RowId('project_id from search_projects or a parent_project_id')

export const ProjectOutput = z.strictObject({
  project: ProjectRow,
  years: z.array(ProjectYearRow).describe('事業の年度（年度の順）。'),
  children: z.array(ProjectRow).describe(`直下の事業（予算書の入れ子の1つ下）。${MAX_CHILDREN} 件まで。`),
})
export type ProjectOutput = z.infer<typeof ProjectOutput>

/** 条件には事業の年度の列に加え、事業の始め・終え・親（first_year・first_year_kind・last_year・last_year_kind・parent_project_id）も使える */
export const ProjectSearchInput = yearSearchInputFor(PROJECT_YEAR_SEARCH)
export const ProjectSearchOutput = z.strictObject({
  project_years: z.array(ProjectYearRow),
  projects: z.array(ProjectRow).describe('この頁の事業の年度が属する事業（project_id の順）。'),
  next_page_token: nextPageToken,
})
export type ProjectSearchOutput = z.infer<typeof ProjectSearchOutput>

export const PROJECT_SEARCH_EXAMPLE = {
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, name: { contains: '子ども' } },
  order_by: [{ column: 'budget_yen', desc: true }],
  page_size: 50,
}

const PROJECTS =
  'A project is a budget-book project line followed across fiscal years; which lines continue the same project is Fudoki\'s judgment. ' +
  'Each project year holds the initial-budget line (initial_expenditure_detail_id, budget_yen) and the settlement line (settlement_expenditure_detail_id, settled_yen) of that year, either may be null. ' +
  'Projects nest like the budget book (parent_project_id): a child project\'s amount is included in its parent\'s, so never add projects together; open the lines with get_expenditure_line for sources. '

const searchDescription =
  'Search project years (one row per project and fiscal year). Each row carries the expenditure subject ids of its lines (initial_expenditure_subject_id, settlement_expenditure_subject_id); the projects of the page come in projects. where can also filter by the project\'s first_year, last_year (first_year_kind / last_year_kind confirmed means the project started / ended that year) and parent_project_id, and by the cofog_code of the subject a line sits in (initial_cofog_code, settlement_cofog_code). ' +
  PROJECTS +
  `Required: fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_LIST} values), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null. Years plus condition values are limited to ${MAX_BINDS}.`

const getDescription =
  'Return one project by project_id: its years and child projects. ' +
  'Evaluation sheets are not included: find them with search_evaluation_sheets (project_ids [this project_id]). ' +
  'first_year_kind before_coverage means the previous year is not covered, so the project may be older; last_year_kind latest means it is in the latest covered year, unknown means the next year is not covered. ' +
  PROJECTS

export const projectTools = {
  get: {
    name: 'get_project',
    title: 'Project across fiscal years',
    description: getDescription,
    input: z.strictObject({ project_id: ProjectId }),
    output: ProjectOutput,
    run: (ctx: Ctx, input: { project_id: string }) => getProject(ctx, input),
  },
  search: {
    name: 'search_projects',
    title: 'Search projects',
    description: searchDescription,
    input: ProjectSearchInput,
    output: ProjectSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof ProjectSearchInput>) => searchProjects(ctx, input),
  },
} satisfies Record<string, Tool>
