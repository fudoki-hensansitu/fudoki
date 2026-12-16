import { z } from 'zod'
import { Id, JurisdictionCode, MAX_SEARCH_BINDS, MAX_EQ_VALUES, MAX_YEARS } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, yearSearchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { Project, ProjectYear } from './domain'
import { getProjectResource, listProjects, listProjectYears, PROJECT_YEAR_SEARCH, searchProjectYears } from './query'

export const ProjectId = Id('事業の ID（project_id）')

export const ProjectListInput = z.strictObject({ jurisdiction_code: JurisdictionCode, page_size: pageSize(), page_token: pageTokenOf('jurisdiction_code') })
export const ProjectList = z.strictObject({ projects: z.array(Project).describe('project_id の順（並びに意味は無い）'), next_page_token: nextPageToken })

export const ProjectYearListInput = z.strictObject({ project_id: ProjectId, page_size: pageSize(), page_token: pageTokenOf('project_id') })
export const ProjectYearList = z.strictObject({ project_years: z.array(ProjectYear).describe('年度の順'), next_page_token: nextPageToken })

export const ProjectSearchInput = yearSearchInputFor(PROJECT_YEAR_SEARCH)
export const ProjectYearSearchOutput = z.strictObject({ project_years: z.array(ProjectYear), next_page_token: nextPageToken })

export const PROJECT_SEARCH_EXAMPLE = {
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, name: { contains: '子ども' } },
  order_by: [{ column: 'budget_yen', desc: true }],
  page_size: 50,
}

const PROJECTS =
  'A project is a budget-book project line followed across fiscal years; which lines continue the same project is Fudoki\'s judgment. ' +
  'Each project year holds the initial-budget line (initial) and the settlement line (settlement) of that year; kind says which exist. Each line is an expenditure detail (detail_id, subject_id, amount_yen); open it with get_expenditure_detail for its print location and source. ' +
  'A project year carries only its own values and project_id: the municipality is on the project (get_project), and the account, kan, kou and moku are on the subject of each line (get_expenditure_subject with subject_id). ' +
  'Projects nest like the budget book (parent_project_id): a child project\'s amount is included in its parent\'s, so never add projects together. '

const searchDescription =
  'Search project years (one per project and fiscal year) across municipalities. ' +
  'Filter columns are flat: initial.detail_id → initial_expenditure_detail_id, initial.subject_id → initial_expenditure_subject_id, initial.amount_yen → budget_yen, and the same for settlement (settlement_expenditure_detail_id, settlement_expenditure_subject_id, settled_yen). ' +
  'where can also filter by values a project year does not carry: jurisdiction_code, account_name and the printed kan, kou and moku of its line (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name; the initial-budget line first); the project\'s first_year, last_year, first_year_kind, last_year_kind (confirmed means the project started / ended that year) and parent_project_id (children of a project), and by the cofog_code of the subject a line sits in (initial_cofog_code, settlement_cofog_code). ' +
  PROJECTS +
  `Required: fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_EQ_VALUES} values), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null. Years plus condition values are limited to ${MAX_SEARCH_BINDS}.`

const getDescription =
  'Return one project by project_id: its latest name, parent, and first and last fiscal year with how certain each is. ' +
  'Use list_project_years for its years. Child projects: search_project_years with where parent_project_id eq [this project_id]. Evaluation sheets: search_evaluation_sheets with where project_id eq [this project_id]. ' +
  PROJECTS

const listDescription =
  'List the projects of one municipality (jurisdiction_code; resolve names with list_jurisdictions; an unknown municipality is NOT_FOUND), paged with page_size and page_token. ' +
  'Each project carries its latest name, parent and first and last fiscal year; open its years with list_project_years. To find projects by name, amount, year or COFOG, use search_project_years. ' +
  PROJECTS

const listYearsDescription = 'List the fiscal years of one project, in year order. ' + PROJECTS

export const projectTools = {
  list: {
    name: 'list_projects',
    title: 'List projects',
    description: listDescription,
    input: ProjectListInput,
    output: ProjectList,
    run: (ctx: Ctx, { jurisdiction_code, ...paging }: z.output<typeof ProjectListInput>) => listProjects(ctx, jurisdiction_code, paging),
  },
  get: {
    name: 'get_project',
    title: 'Get project',
    description: getDescription,
    input: z.strictObject({ project_id: ProjectId }),
    output: Project,
    run: (ctx: Ctx, input: { project_id: string }) => getProjectResource(ctx, input.project_id),
  },
  listYears: {
    name: 'list_project_years',
    title: 'List project years',
    description: listYearsDescription,
    input: ProjectYearListInput,
    output: ProjectYearList,
    run: (ctx: Ctx, { project_id, ...paging }: z.output<typeof ProjectYearListInput>) => listProjectYears(ctx, project_id, paging),
  },
  search: {
    name: 'search_project_years',
    title: 'Search project years',
    description: searchDescription,
    input: ProjectSearchInput,
    output: ProjectYearSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof ProjectSearchInput>) => searchProjectYears(ctx, input),
  },
} satisfies Record<string, Tool>
