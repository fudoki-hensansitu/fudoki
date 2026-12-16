import { z } from 'zod'
import { Breakdown, DocumentKind, FiscalOrigin, FiscalYear, JurisdictionParent, SubjectLevel } from '../shared/domain'
import { getDetail, getRoot, getSubject, listDetails, listSubjects, searchLines } from '../shared/repository/tree'
import { INPUT_HELP, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { AccountName, DEFAULT_EXPENDITURE_PAGE_SIZE, Id, MAX_EXPENDITURE_PAGE_SIZE } from './domain'
import { listExpenditureRoots } from './query'
import { EXPENDITURE, Expenditure, ExpenditureDetail, ExpenditureSubject, toDetail, toExpenditure, toSubject } from './repository'

const ORIGINS_HELP = '結果の科目・内訳が指す出典。origin_id から引く。'

export const ExpenditureListInput = z.strictObject({
  jurisdiction_code: JurisdictionParent,
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'expenditures'),
  page_token: pageTokenOf('jurisdiction_code, fiscal_year, document_kind and account_name'),
})
export const ExpenditureList = z.strictObject({
  expenditures: z.array(Expenditure).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
})

export const ExpenditureId = Id('歳出の ID（list_expenditures の expenditure_id）')
export const SubjectId = Id('科目の ID（subject_id）')
export const DetailId = Id('内訳の ID（detail_id）')

export const SubjectListInput = z.strictObject({
  expenditure_id: ExpenditureId,
  level: SubjectLevel.optional().describe('この段の科目だけを返す'),
  parent_subject_id: SubjectId.optional().describe('この科目の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('expenditure_id, level and parent_subject_id'),
})
export const SubjectList = z.strictObject({
  subjects: z.array(ExpenditureSubject).describe('款・項・目の番号の順'),
  next_page_token: nextPageToken,
})

export const DetailListInput = z.strictObject({
  subject_id: SubjectId,
  breakdown: Breakdown.optional().describe('この分け方の内訳だけを返す'),
  depth: z.int().min(1).optional().describe('この深さの内訳だけを返す（1 が科目の直下）'),
  parent_detail_id: DetailId.optional().describe('この内訳の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('subject_id, breakdown, depth and parent_detail_id'),
})
export const DetailList = z.strictObject({
  details: z.array(ExpenditureDetail).describe('分け方・深さ・番号の順'),
  next_page_token: nextPageToken,
})

export const SubjectSearchInput = searchInputFor(EXPENDITURE.subjects)
export const DetailSearchInput = searchInputFor(EXPENDITURE.details)
export const SubjectSearchOutput = z.strictObject({ subjects: z.array(ExpenditureSubject), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })
export const DetailSearchOutput = z.strictObject({ details: z.array(ExpenditureDetail), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })

export const SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { level: { eq: ['moku'] }, cofog_code: { prefix: '10.4' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

export const DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { jurisdiction_code: { eq: ['131091'] }, breakdown: { eq: ['project'] }, depth: { eq: [1] }, name: { contains: '子ども' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const FILTER_NAMES =
  'Rows carry only their own values and the id of their parent (expenditure_id on a subject, subject_id on a detail); read the municipality, fiscal year, document kind and account from get_expenditure, and the kan and kou a row belongs to from its parent subjects. ' +
  'where can still filter by those parent values: jurisdiction_code, account_name, account_kind, and the printed kan, kou and moku the row belongs to (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name). ' +
  'Other filter columns are flat: a nested field is filtered by its path joined with "_" (cofog.status → cofog_status, cofog.code → cofog_code, interfund_transfer → is_interfund_transfer and interfund_transfer_to, breakdown.kind → breakdown, breakdown.expenditure_setsu_id → expenditure_setsu_id). '

const listDescription =
  'List what Fudoki covers for expenditure: one expenditure per municipality, fiscal year, document kind (initial budget or settlement) and account, with its total and sources. ' +
  'Before searching expenditure, use this tool to check whether the years, document kinds and accounts you want to compare are covered. A municipality with no expenditure has none covered; when a wanted year is not covered, say so and do not treat it as zero. ' +
  'jurisdiction_code is required: the municipality (six digits; resolve names with list_jurisdictions), or "-" for every municipality; an unknown municipality is NOT_FOUND. Filter further by fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 (maximum 1000). ' +
  'Use list_expenditure_subjects with expenditure_id to read its kan, kou and moku.'

const getDescription = 'Return one expenditure by expenditure_id: its municipality, fiscal year, document kind, account, total and sources.'

const listSubjectsDescription =
  'List the subjects of one expenditure: 款 (level "kan"), 項 ("kou") and 目 ("moku"), in printed number order. Filter level "kan" for the top, or parent_subject_id for the children of one subject. ' +
  'Kan of one expenditure add up to total_yen; so do subjects with is_leaf true. Never mix parents and children. Each moku carries its COFOG assignment (cofog). Use list_expenditure_details with subject_id for the projects and setsu below a subject.'

const getSubjectDescription = 'Return one expenditure subject (款・項・目) by subject_id, with its expenditure_id, parent_subject_id, print location and origin_id.'

const listDetailsDescription =
  'List the details printed below one subject (mostly a 目): projects (breakdown "project"), statutory setsu ("setsu") or other source breakdowns ("other"), ordered by breakdown, depth and printed number. ' +
  'Filter breakdown and depth 1 for one way of splitting the subject; details of one breakdown with depth 1 add up to the subject amount (not when the source omits an amount). Never mix breakdowns or depths. Filter parent_detail_id for the children of one detail.'

const getDetailDescription = 'Return one expenditure detail by detail_id, with the subject_id it sits under, its print location and origin_id.'

const searchSubjectsDescription =
  'Search expenditure subjects across municipalities and years: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level: "kan", "kou" or "moku"). ' +
  'For comparisons across municipalities or years, filter level to "moku" (or use cofog_code), then use list_expenditure_details for the details below a 目. Text filters match printed names (name, kan_name, kou_name, moku_name). ' +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: kan of one municipality, year, document kind and account add up to total expenditure. Filtering to is_leaf = true usually gives the same total but can be smaller where the source prints children short of their parent; never mix parents and children. ' +
  'To compare by COFOG, add 目 by cofog_code prefix; an assigned 目 has exactly one code. A 目 with only a division code (e.g. "10") belongs to no group, so do not include it in "10.2*". ' +
  'The sum of all COFOG divisions plus 目 with cofog_status unclassifiable or out_of_scope equals total expenditure.'

const searchDetailsDescription =
  'Search expenditure details across municipalities and years: items printed below a subject (mostly 目), such as projects (breakdown "project", 事業), statutory setsu ("setsu", 節) or other source breakdowns ("other"). ' +
  'Filter breakdown "project" with depth 1 to list projects; department holds the responsible division printed at the end of the name. Narrative body text is not in these tables; if a project name is not printed, search the subject names instead. Narrow by jurisdiction_code when searching names to keep scans small. ' +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: details with the same subject_id, the same breakdown and depth 1 add up to the subject amount (not when the source omits an amount). Never mix breakdowns or depths: project and setsu split the same spending in different ways.'

const subjects = (rows: Parameters<typeof toSubject>[0][]) => rows.map(toSubject)
const details = (rows: Parameters<typeof toDetail>[0][]) => rows.map(toDetail)

export const expenditureTools = {
  list: {
    name: 'list_expenditures',
    title: 'List expenditures',
    description: listDescription,
    input: ExpenditureListInput,
    output: ExpenditureList,
    run: async (ctx: Ctx, input: z.output<typeof ExpenditureListInput>) => {
      const r = await listExpenditureRoots(ctx, input)
      return { expenditures: r.rows.map(toExpenditure), next_page_token: r.next_page_token }
    },
  },
  get: {
    name: 'get_expenditure',
    title: 'Get expenditure',
    description: getDescription,
    input: z.strictObject({ expenditure_id: ExpenditureId }),
    output: Expenditure,
    run: async (ctx: Ctx, input: { expenditure_id: string }) => toExpenditure(await getRoot(ctx, EXPENDITURE, input.expenditure_id)),
  },
  listSubjects: {
    name: 'list_expenditure_subjects',
    title: 'List expenditure subjects (kan, kou, moku)',
    description: listSubjectsDescription,
    input: SubjectListInput,
    output: SubjectList,
    suggests: true,
    run: async (ctx: Ctx, { expenditure_id, page_size, page_token, ...filter }: z.output<typeof SubjectListInput>) => {
      const r = await listSubjects(ctx, EXPENDITURE, expenditure_id, filter, { page_size, page_token })
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token }
    },
  },
  getSubject: {
    name: 'get_expenditure_subject',
    title: 'Get expenditure subject',
    description: getSubjectDescription,
    input: z.strictObject({ subject_id: SubjectId }),
    output: ExpenditureSubject,
    run: async (ctx: Ctx, input: { subject_id: string }) => toSubject(await getSubject(ctx, EXPENDITURE, input.subject_id)),
  },
  listDetails: {
    name: 'list_expenditure_details',
    title: 'List expenditure details (projects, setsu)',
    description: listDetailsDescription,
    input: DetailListInput,
    output: DetailList,
    suggests: true,
    run: async (ctx: Ctx, { subject_id, page_size, page_token, ...filter }: z.output<typeof DetailListInput>) => {
      const r = await listDetails(ctx, EXPENDITURE, subject_id, filter, { page_size, page_token })
      return { details: details(r.rows), next_page_token: r.next_page_token }
    },
  },
  getDetail: {
    name: 'get_expenditure_detail',
    title: 'Get expenditure detail',
    description: getDetailDescription,
    input: z.strictObject({ detail_id: DetailId }),
    output: ExpenditureDetail,
    run: async (ctx: Ctx, input: { detail_id: string }) => toDetail(await getDetail(ctx, EXPENDITURE, input.detail_id)),
  },
  searchSubjects: {
    name: 'search_expenditure_subjects',
    title: 'Search expenditure subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: SubjectSearchInput,
    output: SubjectSearchOutput,
    suggests: true,
    run: async (ctx: Ctx, input: z.output<typeof SubjectSearchInput>) => {
      const r = await searchLines(ctx, EXPENDITURE, 'subjects', input)
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
  searchDetails: {
    name: 'search_expenditure_details',
    title: 'Search expenditure details (projects, setsu)',
    description: searchDetailsDescription,
    input: DetailSearchInput,
    output: DetailSearchOutput,
    suggests: true,
    run: async (ctx: Ctx, input: z.output<typeof DetailSearchInput>) => {
      const r = await searchLines(ctx, EXPENDITURE, 'details', input)
      return { details: details(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
} satisfies Record<string, Tool>
