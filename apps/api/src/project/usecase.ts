import { z } from 'zod'
import { withoutCofog } from '../shared/repository/columns'
import { idsOf, ListParent, listParentIds, MAX_SEARCH_BINDS, MAX_EQ_VALUES, MAX_YEARS, SearchParent, searchParentIds } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, yearSearchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { Project, ProjectName, ProjectYear, ProjectYearName } from './domain'
import { getProjectResource, listProjects, listProjectYears, PROJECT_YEAR_SEARCH, searchProjectYears } from './query'

export { ProjectName, ProjectYearName }

export const ProjectListInput = z.strictObject({
  parent: ListParent('project', false, 'Required parent: the municipality (jurisdictions/{jurisdiction_code}).'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent'),
})
export const ProjectList = z.strictObject({ projects: z.array(Project).describe('事業の ID の順（並びに意味は無い）'), next_page_token: nextPageToken })

export const ProjectYearListInput = z.strictObject({
  parent: ListParent('project_year', false, 'Required parent: the name of the project (jurisdictions/{jurisdiction_code}/projects/{project_id}).'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent'),
})
export const ProjectYearList = z.strictObject({ project_years: z.array(ProjectYear).describe('年度の順'), next_page_token: nextPageToken })

const SEARCH_PARENT =
  'Parent to search under: "jurisdictions/{jurisdiction_code}/projects/{project_id}", where either segment may be "-" to search across municipalities or projects. Defaults to "jurisdictions/-/projects/-".'

const PUBLIC_PROJECT_YEARS = withoutCofog(PROJECT_YEAR_SEARCH)
export const ProjectSearchInput = yearSearchInputFor(PUBLIC_PROJECT_YEARS, { parent: SearchParent('project', SEARCH_PARENT) })
export const ProjectSearchBody = yearSearchInputFor(PUBLIC_PROJECT_YEARS)
export const ProjectYearSearchOutput = z.strictObject({ project_years: z.array(ProjectYear), next_page_token: nextPageToken })

export const PROJECT_SEARCH_EXAMPLE = {
  fiscal_year: { min: 2026, max: 2026 },
  where: { display_name: { contains: '子ども' } },
  order_by: [{ column: 'budget_yen', desc: true }],
  page_size: 50,
}

const PROJECTS =
  'A project is a budget-book project line followed across fiscal years; which lines continue the same project is Fudoki\'s judgment. ' +
  'Each project year holds the initial-budget line (initial) and the settlement line (settlement) of that year; kind says which exist. Each line is an expenditure detail (detail and subject names, amount_yen); open it with get_expenditure_detail for its print location and source. ' +
  'A project year has a name (jurisdictions/{jurisdiction_code}/projects/{project_id}/years/{fiscal_year}) that tells its municipality, project and fiscal year; the account, kan, kou and moku are on the subject of each line (get_expenditure_subject with the subject name). ' +
  'Projects nest like the budget book (parent_project): a child project\'s amount is included in its parent\'s, so never add projects together. '

const searchDescription =
  'Search project years (one per project and fiscal year) across municipalities. parent narrows the search: "jurisdictions/-/projects/-" (the default) searches everything, "jurisdictions/{jurisdiction_code}/projects/-" one municipality, "jurisdictions/{jurisdiction_code}/projects/{project_id}" the years of one project. ' +
  'Filter columns are flat and take ids (the last segment of a name): initial.detail → initial_expenditure_detail_id, initial.subject → initial_expenditure_subject_id, initial.amount_yen → budget_yen, and the same for settlement (settlement_expenditure_detail_id, settlement_expenditure_subject_id, settled_yen); display_name is the year\'s project name. ' +
  'where can also filter by values a project year does not carry: jurisdiction_code, account_name and the printed kan, kou and moku of its line (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name; the initial-budget line first); the project\'s first_year, last_year, first_year_kind, last_year_kind (confirmed means the project started / ended that year) and parent_project_id (children of a project, by id). ' +
  PROJECTS +
  `Required: fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_EQ_VALUES} values), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null. Years plus condition values are limited to ${MAX_SEARCH_BINDS}.`

const getDescription =
  'Return one project by name (jurisdictions/{jurisdiction_code}/projects/{project_id}): its latest name, parent, and first and last fiscal year with how certain each is. ' +
  'Pass the name as parent to list_project_years for its years. Child projects: search_project_years with where parent_project_id eq [the project_id segment]. Evaluation sheets: search_evaluation_sheets with where project_id eq [the project_id segment]. ' +
  PROJECTS

const listDescription =
  'List the projects of one municipality (parent = jurisdictions/{jurisdiction_code}; resolve names with list_jurisdictions; an unknown municipality is NOT_FOUND), paged with page_size and page_token. ' +
  'Each project carries its latest name, parent and first and last fiscal year; open its years with list_project_years. To find projects by name, amount or year, use search_project_years. ' +
  PROJECTS

const listYearsDescription = 'List the fiscal years of one project (parent = the project name), in year order. ' + PROJECTS

export const projectTools = {
  list: {
    name: 'list_projects',
    title: 'List projects',
    description: listDescription,
    input: ProjectListInput,
    output: ProjectList,
    run: (ctx: Ctx, { parent, ...paging }: z.output<typeof ProjectListInput>) => listProjects(ctx, listParentIds('project', false, parent)[0], paging),
  },
  get: {
    name: 'get_project',
    title: 'Get project',
    description: getDescription,
    input: z.strictObject({ name: ProjectName }),
    output: Project,
    run: (ctx: Ctx, input: { name: string }) => getProjectResource(ctx, idsOf('project', input.name)),
  },
  listYears: {
    name: 'list_project_years',
    title: 'List project years',
    description: listYearsDescription,
    input: ProjectYearListInput,
    output: ProjectYearList,
    run: (ctx: Ctx, { parent, ...paging }: z.output<typeof ProjectYearListInput>) => listProjectYears(ctx, listParentIds('project_year', false, parent), paging),
  },
  search: {
    name: 'search_project_years',
    title: 'Search project years',
    description: searchDescription,
    input: ProjectSearchInput,
    output: ProjectYearSearchOutput,
    run: (ctx: Ctx, { parent, ...input }: z.output<typeof ProjectSearchInput>) => searchProjectYears(ctx, input, searchParentIds('project', parent)),
  },
} satisfies Record<string, Tool>

export const projectWebTools = {
  search: { ...projectTools.search, input: yearSearchInputFor(PROJECT_YEAR_SEARCH, { parent: SearchParent('project', SEARCH_PARENT) }) },
} satisfies Record<string, Tool>
