// 事業評価の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { JurisdictionCode, MAX_BINDS, MAX_LIST, MAX_YEARS, RowId } from '../shared/domain'
import { EVALUATION_SHEET_SEARCH } from '../shared/repository/columns'
import { nextPageToken, pageSize, pageTokenOf, yearSearchInputWith, type Ctx, type Tool } from '../shared/usecase'
import { Outlook } from './domain'
import { countSheets, EvaluationOriginRow, EvaluationRow, getEvaluation, getSheet, IndicatorRow, IndicatorValueRow, listEvaluations, searchSheets, SheetRow } from './repository'

const ORIGINS_HELP = '結果の行が指す出典。行の origin_id から引く。'

export const EvaluationId = RowId('evaluation_id from a sheet or search_evaluation_sheets')
export const SheetId = RowId('sheet_id from get_evaluation or search_evaluation_sheets')

export const EvaluationOutput = z.strictObject({
  evaluation: EvaluationRow,
  sheets: z.array(SheetRow).describe('評価シート（ページ）。'),
  next_page_token: nextPageToken.describe('sheets の次のページの token。無ければ null。'),
  origins: z.array(EvaluationOriginRow).describe('この年度の事業評価の出典（評価シートの冊）。'),
})
export type EvaluationOutput = z.infer<typeof EvaluationOutput>

export const SheetOutput = z.strictObject({
  sheet: SheetRow,
  indicators: z.array(IndicatorRow).describe('シートの指標（position の順）。'),
  indicator_values: z.array(IndicatorValueRow).describe('指標の年度ごとの目標と実績。indicator_id で indicators に結ぶ。'),
  origins: z.array(EvaluationOriginRow).describe(ORIGINS_HELP),
})
export type SheetOutput = z.infer<typeof SheetOutput>

/** 事業で絞るときの事業の数の上限 */
export const MAX_PROJECT_IDS = 200
export const SheetSearchInput = yearSearchInputWith(EVALUATION_SHEET_SEARCH, {
  project_ids: z
    .array(z.string().min(1).max(128))
    .min(1)
    .max(MAX_PROJECT_IDS)
    .optional()
    .describe(`Only sheets linked to any of these projects (project_id; up to ${MAX_PROJECT_IDS}).`),
})
export const SheetSearchOutput = z.strictObject({
  sheets: z.array(SheetRow),
  next_page_token: nextPageToken,
  origins: z.array(EvaluationOriginRow).describe(ORIGINS_HELP),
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

const GRADES =
  'Each sheet is one project (a small project in Shinagawa) in one fiscal year (the year the project ran). grade_label and direction are printed on the sheet and worded differently by each municipality; direction_code maps them to a shared code (new, expand, keep, statutory, as_planned, improve, resize, reduce, merge, complete, end, consider_end), and outlook groups that code into A (expand: new, expand) / B (continue: keep, statutory, as_planned) / C (review: improve, resize, reduce) / D (end: merge, complete, end, consider_end). direction_code and outlook are Fudoki judgments; both are null when the printed text does not map. outlook is not a column, so filter by direction_code in where. ' +
  'The evaluation itself is each municipality\'s own; quote grade_label and direction as printed when citing it, and do not rank projects or municipalities by it. '

const searchSheetsDescription =
  'Search project evaluation sheets (事務事業評価). ' +
  GRADES +
  `Required: fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_LIST} values), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null. Years plus condition values are limited to ${MAX_BINDS}. ` +
  'Narrow by jurisdiction_code when searching names. project_ids on each sheet are the projects it was linked to, and the project_ids input returns the sheets linked to any of the given projects (Fudoki\'s judgment); initial_expenditure_subject_id and settlement_expenditure_subject_id are the budget and settlement subjects (目) the sheet\'s printed budget subject matched. where can also filter by the cofog_code of those subjects (initial_cofog_code, settlement_cofog_code). budget_yen and settled_yen are the sheet\'s own amounts and are never added to expenditure lines. ' +
  'Use get_evaluation_sheet for indicators.'

const getEvaluationDescription =
  'Return one project evaluation year of a municipality by evaluation_id: the sources and the evaluation sheets (paged with page_size and page_token). ' +
  GRADES

const getSheetDescription =
  'Return one evaluation sheet by sheet_id with its indicators and the target and actual value per fiscal year, as printed on the sheet (text, not numbers). ' + GRADES

export const EvaluationInput = z.strictObject({ evaluation_id: EvaluationId, page_size: pageSize(), page_token: pageTokenOf('evaluation_id') })

export const EvaluationListInput = z.strictObject({
  jurisdiction_code: JurisdictionCode.optional(),
  page_size: pageSize(),
  page_token: pageTokenOf('jurisdiction_code'),
})
export const EvaluationList = z.strictObject({
  evaluations: z.array(EvaluationRow).describe('自治体コード・年度の順。'),
  next_page_token: nextPageToken,
})

const LIST_EVALUATIONS_DESCRIPTION =
  'List the project evaluation years Fudoki covers: one row per municipality and fiscal year of the evaluated projects. ' +
  'Filter by jurisdiction_code (six digits; resolve names with list_jurisdictions). Pass evaluation_id to get_evaluation, or search sheets across years with search_evaluation_sheets. A municipality with no rows has no evaluation covered.'

const COUNT_SHEETS_DESCRIPTION =
  'Count evaluation sheets matching the same input as search_evaluation_sheets. Rows are grouped by direction_code; each row\'s outlook carries grade A (expand) / B (continue) / C (review) / D (end), so add the size of every row that shares a grade to count a grade (D, for example, spans merge, complete, end and consider_end). A row with a null outlook collects sheets whose direction does not map. ' +
  'Use it for "how many projects were judged to end or be reviewed" style questions instead of paging through search results. page_size, page_token and order_by are ignored.'

export const evaluationTools = {
  list: {
    name: 'list_evaluations',
    title: 'Project evaluation years',
    description: LIST_EVALUATIONS_DESCRIPTION,
    input: EvaluationListInput,
    output: EvaluationList,
    run: (ctx: Ctx, input: z.output<typeof EvaluationListInput>) => listEvaluations(ctx, input),
  },
  get: {
    name: 'get_evaluation',
    title: 'Project evaluation year',
    description: getEvaluationDescription,
    input: EvaluationInput,
    output: EvaluationOutput,
    run: (ctx: Ctx, input: z.output<typeof EvaluationInput>) => getEvaluation(ctx, input),
  },
  getSheet: {
    name: 'get_evaluation_sheet',
    title: 'Project evaluation sheet',
    description: getSheetDescription,
    input: z.strictObject({ sheet_id: SheetId }),
    output: SheetOutput,
    run: (ctx: Ctx, input: { sheet_id: string }) => getSheet(ctx, input),
  },
  searchSheets: {
    name: 'search_evaluation_sheets',
    title: 'Search project evaluation sheets',
    description: searchSheetsDescription,
    input: SheetSearchInput,
    output: SheetSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof SheetSearchInput>) => searchSheets(ctx, input),
  },
  // 事業評価の A〜D の札。条件に当たるシートを方向性の区分ごとに数える（シートを全部 web へ渡さない）。説明は web の内部の RPC（web-ops.ts）のアシスタントの tool に使う
  countSheets: {
    name: 'count_evaluation_sheets',
    title: 'Count project evaluation sheets',
    description: COUNT_SHEETS_DESCRIPTION,
    input: SheetSearchInput,
    output: SheetCountOutput,
    run: (ctx: Ctx, input: z.output<typeof SheetSearchInput>) => countSheets(ctx, input),
  },
} satisfies Record<string, Tool>
