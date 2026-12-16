import { z } from 'zod'
import { Id, JurisdictionParent, MAX_SEARCH_BINDS, MAX_EQ_VALUES, MAX_YEARS } from '../shared/domain'
import { countSheets, EVALUATION_SHEET_SEARCH, listEvaluations, searchSheetResources } from './query'
import { nextPageToken, pageSize, pageTokenOf, yearCountInputFor, yearSearchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { Evaluation, EvaluationOrigin, EvaluationSheet, Outlook } from './domain'
import { getEvaluationRoot, getSheetResource, listSheets } from './repository'

const ORIGINS_HELP = '結果の行が指す出典。行の origin_id から引く。'

export const EvaluationId = Id('事業評価の ID（list_evaluations の evaluation_id）')
export const SheetId = Id('評価シートの ID（sheet_id）')

export const SheetSearchInput = yearSearchInputFor(EVALUATION_SHEET_SEARCH)
export const SheetCountInput = yearCountInputFor(EVALUATION_SHEET_SEARCH)
export const SheetSearchOutput = z.strictObject({
  sheets: z.array(EvaluationSheet),
  next_page_token: nextPageToken,
  origins: z.array(EvaluationOrigin).describe(ORIGINS_HELP),
})
export type SheetSearchOutput = z.infer<typeof SheetSearchOutput>

export const SheetCountOutput = z.strictObject({
  counts: z.array(z.strictObject({ outlook: Outlook, size: z.int().min(0).describe('当たるシートの数') })).describe('方向性の区分ごとのシートの数。区分の当たらないシートは outlook が空の1行にまとめる'),
})
export type SheetCountOutput = z.infer<typeof SheetCountOutput>

export const SHEET_SEARCH_EXAMPLE = {
  fiscal_year: { min: 2024, max: 2024 },
  where: { jurisdiction_code: { eq: ['131091'] }, name: { contains: '子ども' } },
  order_by: [{ column: 'settled_yen', desc: true }],
  page_size: 50,
}

export const SHEET_COUNT_EXAMPLE = {
  fiscal_year: { min: 2024, max: 2024 },
  where: { jurisdiction_code: { eq: ['131091'] }, name: { contains: '子ども' } },
}

const GRADES =
  'Each sheet is one project (a small project in Shinagawa) in one fiscal year (the year the project ran). printed_grade and direction are printed on the sheet and worded differently by each municipality; direction_code maps them to a shared code (new, expand, keep, statutory, as_planned, improve, resize, reduce, merge, complete, end, consider_end), and outlook groups that code into A (expand: new, expand) / B (continue: keep, statutory, as_planned) / C (review: improve, resize, reduce) / D (end: merge, complete, end, consider_end). direction_code and outlook are Fudoki judgments; both are null when the printed text does not map. outlook is not a column, so filter by direction_code in where. ' +
  'The evaluation itself is each municipality\'s own; quote printed_grade and direction as printed when citing it, and do not rank projects or municipalities by it. '

const searchSheetsDescription =
  'Search evaluation sheets (事務事業評価). bureau is the printed 部 and department the printed 課 in charge. ' +
  GRADES +
  `Required: fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_EQ_VALUES} values), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null. Years plus condition values are limited to ${MAX_SEARCH_BINDS}. ` +
  'Narrow by jurisdiction_code when searching names. Each sheet carries evaluation_id; its municipality and fiscal year are on the evaluation (get_evaluation), while where can still filter by jurisdiction_code. project_ids on each sheet are the projects it was linked to (Fudoki\'s judgment); where.project_id matches the sheets linked to a matching project (eq: linked to any listed project; not_eq: linked to none of them; is_null true: linked to no project); initial_expenditure_subject_id and settlement_expenditure_subject_id are the budget and settlement subjects (目) the sheet\'s printed budget subject matched. where can also filter by the cofog_code of those subjects (initial_cofog_code, settlement_cofog_code). budget_yen and settled_yen are the sheet\'s own amounts and are never added to expenditure lines. ' +
  'Each sheet carries its indicators with the target and actual value per fiscal year, as printed (text, not numbers).'

const getEvaluationDescription = 'Return one project evaluation year of a municipality by evaluation_id, with its sources. Use list_evaluation_sheets for its sheets.'

const listSheetsDescription = 'List the evaluation sheets of one project evaluation year, in printed order (paged with page_size and page_token). ' + GRADES

const getSheetDescription =
  'Return one evaluation sheet by sheet_id with its indicators and the target and actual value per fiscal year, as printed on the sheet (text, not numbers). ' + GRADES

export const SheetListInput = z.strictObject({ evaluation_id: EvaluationId, page_size: pageSize(), page_token: pageTokenOf('evaluation_id') })
export const SheetList = z.strictObject({ sheets: z.array(EvaluationSheet).describe('冊・頁の順'), next_page_token: nextPageToken })

export const EvaluationListInput = z.strictObject({
  jurisdiction_code: JurisdictionParent,
  page_size: pageSize(),
  page_token: pageTokenOf('jurisdiction_code'),
})
export const EvaluationList = z.strictObject({
  evaluations: z.array(Evaluation).describe('自治体コード・年度の順。'),
  next_page_token: nextPageToken,
})

const LIST_EVALUATIONS_DESCRIPTION =
  'List the project evaluation years Fudoki covers: one row per municipality and fiscal year of the evaluated projects. ' +
  'jurisdiction_code is required: the municipality (six digits; resolve names with list_jurisdictions), or "-" for every municipality; an unknown municipality is NOT_FOUND. Pass evaluation_id to list_evaluation_sheets, or search sheets across years with search_evaluation_sheets. A municipality with no rows has no evaluation covered.'

const COUNT_SHEETS_DESCRIPTION =
  'Count evaluation sheets matching the same fiscal_year and where as search_evaluation_sheets. Rows are grouped by direction_code; each row\'s outlook carries grade A (expand) / B (continue) / C (review) / D (end), so add the size of every row that shares a grade to count a grade (D, for example, spans merge, complete, end and consider_end). A row with a null outlook collects sheets whose direction does not map. ' +
  'Use it for "how many projects were judged to end or be reviewed" style questions instead of paging through search results.'

export const evaluationTools = {
  list: {
    name: 'list_evaluations',
    title: 'List project evaluations',
    description: LIST_EVALUATIONS_DESCRIPTION,
    input: EvaluationListInput,
    output: EvaluationList,
    run: (ctx: Ctx, input: z.output<typeof EvaluationListInput>) => listEvaluations(ctx, input),
  },
  get: {
    name: 'get_evaluation',
    title: 'Get project evaluation',
    description: getEvaluationDescription,
    input: z.strictObject({ evaluation_id: EvaluationId }),
    output: Evaluation,
    run: (ctx: Ctx, input: { evaluation_id: string }) => getEvaluationRoot(ctx, input.evaluation_id),
  },
  listSheets: {
    name: 'list_evaluation_sheets',
    title: 'List evaluation sheets',
    description: listSheetsDescription,
    input: SheetListInput,
    output: SheetList,
    run: (ctx: Ctx, { evaluation_id, ...paging }: z.output<typeof SheetListInput>) => listSheets(ctx, evaluation_id, paging),
  },
  getSheet: {
    name: 'get_evaluation_sheet',
    title: 'Get evaluation sheet',
    description: getSheetDescription,
    input: z.strictObject({ sheet_id: SheetId }),
    output: EvaluationSheet,
    run: (ctx: Ctx, input: { sheet_id: string }) => getSheetResource(ctx, input.sheet_id),
  },
  searchSheets: {
    name: 'search_evaluation_sheets',
    title: 'Search evaluation sheets',
    description: searchSheetsDescription,
    input: SheetSearchInput,
    output: SheetSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof SheetSearchInput>) => searchSheetResources(ctx, input),
  },
  countSheets: {
    name: 'count_evaluation_sheets',
    title: 'Count evaluation sheets',
    description: COUNT_SHEETS_DESCRIPTION,
    input: SheetCountInput,
    output: SheetCountOutput,
    run: (ctx: Ctx, input: z.output<typeof SheetCountInput>) => countSheets(ctx, input),
  },
} satisfies Record<string, Tool>
