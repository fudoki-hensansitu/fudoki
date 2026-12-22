import { z } from 'zod'
import { Breakdown, childIdsOf, DocumentKind, FiscalOrigin, FiscalYear, idsOf, ListParent, listParentIds, SearchParent, searchParentIds, SubjectLevel } from '../shared/domain'
import { withoutCofog } from '../shared/repository/columns'
import { getDetail, getRoot, getSubject, listDetails, listSubjects, searchLines } from '../shared/repository/tree'
import { INPUT_HELP, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { AccountName, DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from './domain'
import { listExpenditureRoots } from './query'
import { EXPENDITURE, Expenditure, ExpenditureDetail, ExpenditureDetailName, ExpenditureName, ExpenditureSubject, ExpenditureSubjectName, ExpenditureSubjectWithCofog, toDetail, toExpenditure, toSubject, toSubjectWithCofog } from './repository'

export { ExpenditureDetailName, ExpenditureName, ExpenditureSubjectName }

const ORIGINS_HELP = '結果の科目・内訳が指す出典。origin_id から引く。'

export const ExpenditureListInput = z.strictObject({
  parent: ListParent('expenditure', true, 'Required parent: "jurisdictions/{jurisdiction_code}" for one municipality (six digits; resolve names with list_jurisdictions), or "jurisdictions/-" for every municipality.'),
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'expenditures'),
  page_token: pageTokenOf('parent, fiscal_year, document_kind and account_name'),
})
export const ExpenditureList = z.strictObject({
  expenditures: z.array(Expenditure).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
})

const EXPENDITURE_PARENT = 'Required parent: the name of the expenditure (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}).'

export const SubjectListInput = z.strictObject({
  parent: ListParent('expenditure_subject', false, EXPENDITURE_PARENT),
  level: SubjectLevel.optional().describe('この段の科目だけを返す'),
  parent_subject: ExpenditureSubjectName.optional().describe('この科目（name）の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent, level and parent_subject'),
})
export const SubjectList = z.strictObject({
  subjects: z.array(ExpenditureSubject).describe('款・項・目の番号の順'),
  next_page_token: nextPageToken,
})

export const DetailListInput = z.strictObject({
  parent: ListParent('expenditure_detail', false, EXPENDITURE_PARENT),
  subject: ExpenditureSubjectName.optional().describe('この科目（name）の下の内訳だけを返す'),
  breakdown: Breakdown.optional().describe('この分け方の内訳だけを返す'),
  depth: z.int().min(1).optional().describe('この深さの内訳だけを返す（1 が科目の直下）'),
  parent_detail: ExpenditureDetailName.optional().describe('この内訳（name）の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent, subject, breakdown, depth and parent_detail'),
})
export const DetailList = z.strictObject({
  details: z.array(ExpenditureDetail).describe('科目・分け方・深さ・番号の順'),
  next_page_token: nextPageToken,
})

const SEARCH_PARENT =
  'Parent to search under: "jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}", where either segment may be "-" to search across municipalities or expenditures. Defaults to "jurisdictions/-/expenditures/-".'
export const SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { level: { eq: ['moku'] }, display_name: { contains: '児童福祉' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

export const DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { breakdown: { eq: ['project'] }, depth: { eq: [1] }, display_name: { contains: '子ども' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const FILTER_NAMES =
  'Rows carry their own values and a name (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}/subjects/{subject_id} or …/details/{detail_id}) that tells the municipality and the expenditure they belong to; read the fiscal year, document kind and account from get_expenditure with the parent name, and the kan and kou a row belongs to from parent_subject (subjects) or subject (details). ' +
  'where can still filter by those parent values: jurisdiction_code, account_name, account_kind, and the printed kan, kou and moku the row belongs to (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name). ' +
  'where filters ids by the last segment of a name (expenditure_id, subject_id, parent_subject_id, detail_id, parent_detail_id). ' +
  'Other filter columns are flat: a nested field is filtered by its path joined with "_" (interfund_transfer → is_interfund_transfer and interfund_transfer_to, breakdown.kind → breakdown, breakdown.expenditure_setsu_id → expenditure_setsu_id). '

const listDescription =
  'List what Fudoki covers for expenditure: one expenditure per municipality, fiscal year, document kind (initial budget or settlement) and account, with its total and sources. ' +
  'Before searching expenditure, use this tool to check whether the years, document kinds and accounts you want to compare are covered. A municipality with no expenditure has none covered; when a wanted year is not covered, say so and do not treat it as zero. ' +
  'parent is required: "jurisdictions/{jurisdiction_code}" (six digits; resolve names with list_jurisdictions), or "jurisdictions/-" for every municipality; an unknown municipality is NOT_FOUND. Filter further by fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 (maximum 1000). ' +
  'Each expenditure has a name (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}); pass it as parent to list_expenditure_subjects to read its kan, kou and moku.'

const getDescription = 'Return one expenditure by name (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}): its fiscal year, document kind, account, total and sources. The municipality is the jurisdiction in the name.'

const listSubjectsDescription =
  'List the subjects of one expenditure (parent = the expenditure name): 款 (level "kan"), 項 ("kou") and 目 ("moku"), in printed number order. Filter level "kan" for the top, or parent_subject (a subject name) for the children of one subject. ' +
  'Kan of one expenditure add up to total_yen; so do subjects with is_leaf true. Never mix parents and children. Use list_expenditure_details with the same parent and subject for the projects and setsu below a subject.'

const getSubjectDescription = 'Return one expenditure subject (款・項・目) by name (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}/subjects/{subject_id}), with parent_subject, its print location and origin_id.'

const listDetailsDescription =
  'List the details of one expenditure (parent = the expenditure name), mostly printed below a 目: projects (breakdown "project"), statutory setsu ("setsu") or other source breakdowns ("other"). Filter subject (a subject name) for the details below one subject; rows are ordered by subject, breakdown, depth and printed number. ' +
  'Filter subject, breakdown and depth 1 for one way of splitting the subject; details of one breakdown with depth 1 add up to the subject amount (not when the source omits an amount or prints only the main projects of a subject). Never mix breakdowns or depths. Filter parent_detail (a detail name) for the children of one detail.'

const getDetailDescription = 'Return one expenditure detail by name (jurisdictions/{jurisdiction_code}/expenditures/{expenditure_id}/details/{detail_id}), with the subject it sits under, its print location and origin_id.'

const searchSubjectsDescription =
  'Search expenditure subjects across municipalities and years: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level: "kan", "kou" or "moku"). ' +
  'parent narrows the search: "jurisdictions/-/expenditures/-" (the default) searches everything, "jurisdictions/{jurisdiction_code}/expenditures/-" one municipality. ' +
  'For comparisons across municipalities or years, filter level to "moku", then use list_expenditure_details for the details below a 目. Text filters match printed names (display_name, kan_name, kou_name, moku_name). ' +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: kan of one municipality, year, document kind and account add up to total expenditure. Filtering to is_leaf = true usually gives the same total but can be smaller where the source prints children short of their parent; never mix parents and children.'

const searchDetailsDescription =
  'Search expenditure details across municipalities and years: items printed below a subject (mostly 目), such as projects (breakdown "project", 事業), statutory setsu ("setsu", 節) or other source breakdowns ("other"). ' +
  'parent narrows the search: "jurisdictions/-/expenditures/-" (the default) searches everything, "jurisdictions/{jurisdiction_code}/expenditures/-" one municipality; narrow by municipality when searching names to keep scans small. ' +
  'Filter breakdown "project" with depth 1 to list projects; department holds the responsible division, printed in its own column or line, or at the end of the name. Narrative body text is not in these tables; if a project name is not printed, search the subject names instead. ' +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: details with the same subject, the same breakdown and depth 1 add up to the subject amount (not when the source omits an amount or prints only the main projects of a subject). Never mix breakdowns or depths: project and setsu split the same spending in different ways.'

const subjects = (rows: Parameters<typeof toSubject>[0][]) => rows.map(toSubject)
const details = (rows: Parameters<typeof toDetail>[0][]) => rows.map(toDetail)

const PUBLIC_SUBJECTS = withoutCofog(EXPENDITURE.subjects)
export const SubjectSearchInput = searchInputFor(PUBLIC_SUBJECTS, { parent: SearchParent('expenditure', SEARCH_PARENT) })
export const DetailSearchInput = searchInputFor(EXPENDITURE.details, { parent: SearchParent('expenditure', SEARCH_PARENT) })
export const SubjectSearchBody = searchInputFor(PUBLIC_SUBJECTS)
export const DetailSearchBody = searchInputFor(EXPENDITURE.details)
export const SubjectSearchOutput = z.strictObject({ subjects: z.array(ExpenditureSubject), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })
export const DetailSearchOutput = z.strictObject({ details: z.array(ExpenditureDetail), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })

export const expenditureTools = {
  list: {
    name: 'list_expenditures',
    title: 'List expenditures',
    description: listDescription,
    input: ExpenditureListInput,
    output: ExpenditureList,
    run: async (ctx: Ctx, { parent, ...input }: z.output<typeof ExpenditureListInput>) => {
      const [jurisdiction_code] = listParentIds('expenditure', true, parent)
      const r = await listExpenditureRoots(ctx, { jurisdiction_code, ...input })
      return { expenditures: r.rows.map(toExpenditure), next_page_token: r.next_page_token }
    },
  },
  get: {
    name: 'get_expenditure',
    title: 'Get expenditure',
    description: getDescription,
    input: z.strictObject({ name: ExpenditureName }),
    output: Expenditure,
    run: async (ctx: Ctx, input: { name: string }) => {
      const [j, e] = idsOf('expenditure', input.name)
      return toExpenditure(await getRoot(ctx, EXPENDITURE, j, e))
    },
  },
  listSubjects: {
    name: 'list_expenditure_subjects',
    title: 'List expenditure subjects (kan, kou, moku)',
    description: listSubjectsDescription,
    input: SubjectListInput,
    output: SubjectList,
    suggests: true,
    run: async (ctx: Ctx, { parent, parent_subject, level, page_size, page_token }: z.output<typeof SubjectListInput>) => {
      const p = listParentIds('expenditure_subject', false, parent)
      const parent_subject_id = parent_subject === undefined ? undefined : childIdsOf('expenditure_subject', parent_subject, p, 'parent_subject')[2]
      const r = await listSubjects(ctx, EXPENDITURE, p[0], p[1], { level, parent_subject_id }, { page_size, page_token })
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token }
    },
  },
  getSubject: {
    name: 'get_expenditure_subject',
    title: 'Get expenditure subject',
    description: getSubjectDescription,
    input: z.strictObject({ name: ExpenditureSubjectName }),
    output: ExpenditureSubject,
    run: async (ctx: Ctx, input: { name: string }) => toSubject(await getSubject(ctx, EXPENDITURE, idsOf('expenditure_subject', input.name))),
  },
  listDetails: {
    name: 'list_expenditure_details',
    title: 'List expenditure details (projects, setsu)',
    description: listDetailsDescription,
    input: DetailListInput,
    output: DetailList,
    suggests: true,
    run: async (ctx: Ctx, { parent, subject, parent_detail, breakdown, depth, page_size, page_token }: z.output<typeof DetailListInput>) => {
      const p = listParentIds('expenditure_detail', false, parent)
      const subject_id = subject === undefined ? undefined : childIdsOf('expenditure_subject', subject, p, 'subject')[2]
      const parent_detail_id = parent_detail === undefined ? undefined : childIdsOf('expenditure_detail', parent_detail, p, 'parent_detail')[2]
      const r = await listDetails(ctx, EXPENDITURE, p[0], p[1], { subject_id, breakdown, depth, parent_detail_id }, { page_size, page_token })
      return { details: details(r.rows), next_page_token: r.next_page_token }
    },
  },
  getDetail: {
    name: 'get_expenditure_detail',
    title: 'Get expenditure detail',
    description: getDetailDescription,
    input: z.strictObject({ name: ExpenditureDetailName }),
    output: ExpenditureDetail,
    run: async (ctx: Ctx, input: { name: string }) => toDetail(await getDetail(ctx, EXPENDITURE, idsOf('expenditure_detail', input.name))),
  },
  searchSubjects: {
    name: 'search_expenditure_subjects',
    title: 'Search expenditure subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: SubjectSearchInput,
    output: SubjectSearchOutput,
    suggests: true,
    run: async (ctx: Ctx, input: z.output<typeof SubjectSearchInput>) => {
      const r = await searchLines(ctx, EXPENDITURE, 'subjects', input, searchParentIds('expenditure', input.parent))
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
      const r = await searchLines(ctx, EXPENDITURE, 'details', input, searchParentIds('expenditure', input.parent))
      return { details: details(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
} satisfies Record<string, Tool>

const WebSubjectSearchInput = searchInputFor(EXPENDITURE.subjects, { parent: SearchParent('expenditure', SEARCH_PARENT) })

export const expenditureWebTools = {
  getSubject: {
    ...expenditureTools.getSubject,
    output: ExpenditureSubjectWithCofog,
    run: async (ctx: Ctx, input: { name: string }) => toSubjectWithCofog(await getSubject(ctx, EXPENDITURE, idsOf('expenditure_subject', input.name))),
  },
  searchSubjects: {
    ...expenditureTools.searchSubjects,
    input: WebSubjectSearchInput,
    output: SubjectSearchOutput.extend({ subjects: z.array(ExpenditureSubjectWithCofog) }),
    run: async (ctx: Ctx, input: z.output<typeof WebSubjectSearchInput>) => {
      const r = await searchLines(ctx, EXPENDITURE, 'subjects', input, searchParentIds('expenditure', input.parent))
      return { subjects: r.rows.map(toSubjectWithCofog), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
} satisfies Record<string, Tool>
