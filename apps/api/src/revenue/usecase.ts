import { z } from 'zod'
import { childIdsOf, DocumentKind, FiscalOrigin, FiscalYear, idsOf, ListParent, listParentIds, SearchParent, searchParentIds, SubjectLevel } from '../shared/domain'
import { getDetail, getRoot, getSubject, listDetails, listSubjects, searchLines, type LocatedRow } from '../shared/repository/tree'
import { INPUT_HELP, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { AccountName, DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from '../expenditure/domain'
import { listRevenueRoots } from './query'
import { REVENUE, Revenue, RevenueDetail, RevenueDetailName, RevenueName, RevenueSubject, RevenueSubjectName, toRevenue, toRevenueDetail, toRevenueSubject } from './repository'

const ORIGINS_HELP = '結果の科目・内訳が指す出典。origin_id から引く。'
const COVERAGE =
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero. Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Never add initial and settlement amounts.'

const REVENUE_PARENT = 'Required parent: the name of the revenue (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}).'
const SEARCH_PARENT =
  'Parent to search under: "jurisdictions/{jurisdiction_code}/revenues/{revenue_id}", where either segment may be "-" to search across municipalities or revenues. Defaults to "jurisdictions/-/revenues/-".'

export const RevenueListInput = z.strictObject({
  parent: ListParent('revenue', true, 'Required parent: "jurisdictions/{jurisdiction_code}" for one municipality, or "jurisdictions/-" for every municipality.'),
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'revenues'),
  page_token: pageTokenOf('parent, fiscal_year, document_kind and account_name'),
})
export const RevenueList = z.strictObject({
  revenues: z.array(Revenue).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
})

export const RevenueSubjectListInput = z.strictObject({
  parent: ListParent('revenue_subject', false, REVENUE_PARENT),
  level: SubjectLevel.optional().describe('この段の科目だけを返す'),
  parent_subject: RevenueSubjectName.optional().describe('この科目（name）の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent, level and parent_subject'),
})
export const RevenueSubjectList = z.strictObject({ subjects: z.array(RevenueSubject).describe('款・項・目の番号の順'), next_page_token: nextPageToken })

export const RevenueDetailListInput = z.strictObject({
  parent: ListParent('revenue_detail', false, REVENUE_PARENT),
  subject: RevenueSubjectName.optional().describe('この科目（name）の下の内訳だけを返す'),
  depth: z.int().min(1).optional().describe('この深さの内訳だけを返す（1 が科目の直下）'),
  parent_detail: RevenueDetailName.optional().describe('この内訳（name）の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('parent, subject, depth and parent_detail'),
})
export const RevenueDetailList = z.strictObject({ details: z.array(RevenueDetail).describe('科目・深さ・番号の順'), next_page_token: nextPageToken })

export const RevenueSubjectSearchInput = searchInputFor(REVENUE.subjects, { parent: SearchParent('revenue', SEARCH_PARENT) })
export const RevenueDetailSearchInput = searchInputFor(REVENUE.details, { parent: SearchParent('revenue', SEARCH_PARENT) })
export const RevenueSubjectSearchOutput = z.strictObject({ subjects: z.array(RevenueSubject), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })
export const RevenueDetailSearchOutput = z.strictObject({ details: z.array(RevenueDetail), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })

const REVENUE_SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { kan_name: { eq: ['特別区税'] }, level: { eq: ['kou'] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const REVENUE_DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { kan_name: { eq: ['特別区税'] }, depth: { eq: [1] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const FILTER_NAMES =
  'Rows carry their own values and a name (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}/subjects/{subject_id} or …/details/{detail_id}) that tells the municipality and the revenue they belong to; read the fiscal year, document kind and account from get_revenue with the parent name, and the kan and kou a row belongs to from parent_subject (subjects) or subject (details). ' +
  'where can still filter by those parent values: jurisdiction_code, account_name, account_kind, and the printed kan, kou and moku the row belongs to (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name). ' +
  'where filters ids by the last segment of a name (revenue_id, subject_id, parent_subject_id, detail_id, parent_detail_id). '

const CATEGORY =
  'category is a Fudoki judgment that groups kan of municipal general accounts: local_tax (local taxes), general_grant (money distributed by the national and prefectural governments without a set purpose: shared taxes, grants and 地方交付税), ' +
  'specific_grant (national and prefectural disbursements for set purposes), borrowing and other. '

const listDescription =
  'List what Fudoki covers for revenue (歳入): one revenue per municipality, fiscal year, document kind and account, with its total and sources. ' +
  'parent is required: "jurisdictions/{jurisdiction_code}" (six digits; resolve names with list_jurisdictions), or "jurisdictions/-" for every municipality; an unknown municipality is NOT_FOUND. Filter further by fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 (maximum 1000). ' +
  'Each revenue has a name (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}); pass it as parent to list_revenue_subjects to read its kan, kou and moku. ' +
  COVERAGE

const listSubjectsDescription =
  'List the subjects of one revenue (parent = the revenue name): 款 (level "kan"), 項 ("kou") and 目 ("moku"), in printed number order. Filter level "kan" for the top, or parent_subject (a subject name) for the children of one subject. ' +
  'Kan add up to total_yen; so do subjects with is_leaf true. Never mix parents and children. ' +
  CATEGORY +
  'Use list_revenue_details with the same parent and subject for the 節 below a subject.'

const listDetailsDescription =
  'List the details of one revenue (parent = the revenue name): 節 (e.g. 現年課税分・滞納繰越分 under a tax 目) and the lines printed below them. Filter subject (a subject name) for the details below one subject; rows are ordered by subject, depth and printed number. ' +
  'Revenue 節 classify kinds of income and are not the statutory expenditure setsu. Details with depth 1 add up to the subject amount (except rows without a printed amount). Never mix depths. Filter parent_detail (a detail name) for the children of one detail.'

const searchSubjectsDescription =
  'Search revenue subjects across municipalities and years: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level: "kan", "kou" or "moku"), e.g. the 項 of a local-tax kan such as 特別区民税 or 市民税・固定資産税. ' +
  'parent narrows the search: "jurisdictions/-/revenues/-" (the default) searches everything, "jurisdictions/{jurisdiction_code}/revenues/-" one municipality. Text filters match printed names (display_name, kan_name, kou_name, moku_name). ' +
  CATEGORY +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: kan of one municipality, year, document kind and account add up to total revenue; so do subjects with is_leaf = true. Never mix parents and children. ' +
  COVERAGE

const searchDetailsDescription =
  'Search revenue details across municipalities and years: items printed below a revenue subject (mostly 目), such as 節 and the lines printed below them. ' +
  'Revenue 節 classify kinds of income and are not the statutory expenditure setsu. parent narrows the search as in search_revenue_subjects. ' +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: details with depth = 1 under one subject add up to the subject amount (except rows without a printed amount). Never mix depths. ' +
  COVERAGE

const subjects = (rows: LocatedRow[]) => rows.map(toRevenueSubject)
const details = (rows: LocatedRow[]) => rows.map(toRevenueDetail)

export const revenueTools = {
  list: {
    name: 'list_revenues',
    title: 'List revenues',
    summary: '歳入（資料×会計）の一覧',
    description: listDescription,
    input: RevenueListInput,
    output: RevenueList,
    run: async (ctx: Ctx, { parent, ...input }: z.output<typeof RevenueListInput>) => {
      const [jurisdiction_code] = listParentIds('revenue', true, parent)
      const r = await listRevenueRoots(ctx, { jurisdiction_code, ...input })
      return { revenues: r.rows.map(toRevenue), next_page_token: r.next_page_token }
    },
  },
  get: {
    name: 'get_revenue',
    title: 'Get revenue',
    summary: '歳入を取得する',
    description: 'Return one revenue by name (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}): its fiscal year, document kind, account, total and sources. The municipality is the jurisdiction in the name.',
    input: z.strictObject({ name: RevenueName }),
    output: Revenue,
    run: async (ctx: Ctx, input: { name: string }) => {
      const [j, r] = idsOf('revenue', input.name)
      return toRevenue(await getRoot(ctx, REVENUE, j, r))
    },
  },
  listSubjects: {
    name: 'list_revenue_subjects',
    title: 'List revenue subjects (kan, kou, moku)',
    summary: '歳入の科目（款・項・目）の一覧',
    description: listSubjectsDescription,
    input: RevenueSubjectListInput,
    output: RevenueSubjectList,
    run: async (ctx: Ctx, { parent, parent_subject, level, page_size, page_token }: z.output<typeof RevenueSubjectListInput>) => {
      const p = listParentIds('revenue_subject', false, parent)
      const parent_subject_id = parent_subject === undefined ? undefined : childIdsOf('revenue_subject', parent_subject, p, 'parent_subject')[2]
      const r = await listSubjects(ctx, REVENUE, p[0], p[1], { level, parent_subject_id }, { page_size, page_token })
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token }
    },
  },
  getSubject: {
    name: 'get_revenue_subject',
    title: 'Get revenue subject',
    summary: '歳入の科目を取得する',
    description: 'Return one revenue subject (款・項・目) by name (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}/subjects/{subject_id}), with parent_subject, its print location and origin_id.',
    input: z.strictObject({ name: RevenueSubjectName }),
    output: RevenueSubject,
    run: async (ctx: Ctx, input: { name: string }) => toRevenueSubject(await getSubject(ctx, REVENUE, idsOf('revenue_subject', input.name))),
  },
  listDetails: {
    name: 'list_revenue_details',
    title: 'List revenue details (setsu)',
    summary: '歳入の内訳（節）の一覧',
    description: listDetailsDescription,
    input: RevenueDetailListInput,
    output: RevenueDetailList,
    run: async (ctx: Ctx, { parent, subject, parent_detail, depth, page_size, page_token }: z.output<typeof RevenueDetailListInput>) => {
      const p = listParentIds('revenue_detail', false, parent)
      const subject_id = subject === undefined ? undefined : childIdsOf('revenue_subject', subject, p, 'subject')[2]
      const parent_detail_id = parent_detail === undefined ? undefined : childIdsOf('revenue_detail', parent_detail, p, 'parent_detail')[2]
      const r = await listDetails(ctx, REVENUE, p[0], p[1], { subject_id, depth, parent_detail_id }, { page_size, page_token })
      return { details: details(r.rows), next_page_token: r.next_page_token }
    },
  },
  getDetail: {
    name: 'get_revenue_detail',
    title: 'Get revenue detail',
    summary: '歳入の内訳を取得する',
    description: 'Return one revenue detail by name (jurisdictions/{jurisdiction_code}/revenues/{revenue_id}/details/{detail_id}), with the subject it sits under, its print location and origin_id.',
    input: z.strictObject({ name: RevenueDetailName }),
    output: RevenueDetail,
    run: async (ctx: Ctx, input: { name: string }) => toRevenueDetail(await getDetail(ctx, REVENUE, idsOf('revenue_detail', input.name))),
  },
  searchSubjects: {
    name: 'search_revenue_subjects',
    title: 'Search revenue subjects (kan, kou, moku)',
    summary: '歳入の科目（款・項・目）を検索する',
    description: searchSubjectsDescription,
    input: RevenueSubjectSearchInput,
    body: { schema: searchInputFor(REVENUE.subjects), example: REVENUE_SUBJECT_SEARCH_EXAMPLE },
    output: RevenueSubjectSearchOutput,
    run: async (ctx: Ctx, input: z.output<typeof RevenueSubjectSearchInput>) => {
      const r = await searchLines(ctx, REVENUE, 'subjects', input, searchParentIds('revenue', input.parent))
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
  searchDetails: {
    name: 'search_revenue_details',
    title: 'Search revenue details (setsu)',
    summary: '歳入の内訳（節）を検索する',
    description: searchDetailsDescription,
    input: RevenueDetailSearchInput,
    body: { schema: searchInputFor(REVENUE.details), example: REVENUE_DETAIL_SEARCH_EXAMPLE },
    output: RevenueDetailSearchOutput,
    run: async (ctx: Ctx, input: z.output<typeof RevenueDetailSearchInput>) => {
      const r = await searchLines(ctx, REVENUE, 'details', input, searchParentIds('revenue', input.parent))
      return { details: details(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
} satisfies Record<string, Tool>
