import { z } from 'zod'
import { DocumentKind, FiscalOrigin, FiscalYear, JurisdictionParent, SubjectLevel } from '../shared/domain'
import { getDetail, getRoot, getSubject, listDetails, listSubjects, searchLines, type LocatedRow } from '../shared/repository/tree'
import { INPUT_HELP, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { AccountName, DEFAULT_EXPENDITURE_PAGE_SIZE, Id, MAX_EXPENDITURE_PAGE_SIZE } from '../expenditure/domain'
import { listRevenueRoots } from './query'
import { REVENUE, Revenue, RevenueDetail, RevenueSubject, toRevenue, toRevenueDetail, toRevenueSubject } from './repository'

const ORIGINS_HELP = '結果の科目・内訳が指す出典。origin_id から引く。'
const COVERAGE =
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero. Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Never add initial and settlement amounts.'

export const RevenueId = Id('歳入の ID（list_revenues の revenue_id）')
export const RevenueSubjectId = Id('科目の ID（subject_id）')
export const RevenueDetailId = Id('内訳の ID（detail_id）')

export const RevenueListInput = z.strictObject({
  jurisdiction_code: JurisdictionParent,
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'revenues'),
  page_token: pageTokenOf('jurisdiction_code, fiscal_year, document_kind and account_name'),
})
export const RevenueList = z.strictObject({
  revenues: z.array(Revenue).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
})

export const RevenueSubjectListInput = z.strictObject({
  revenue_id: RevenueId,
  level: SubjectLevel.optional().describe('この段の科目だけを返す'),
  parent_subject_id: RevenueSubjectId.optional().describe('この科目の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('revenue_id, level and parent_subject_id'),
})
export const RevenueSubjectList = z.strictObject({ subjects: z.array(RevenueSubject).describe('款・項・目の番号の順'), next_page_token: nextPageToken })

export const RevenueDetailListInput = z.strictObject({
  subject_id: RevenueSubjectId,
  depth: z.int().min(1).optional().describe('この深さの内訳だけを返す（1 が科目の直下）'),
  parent_detail_id: RevenueDetailId.optional().describe('この内訳の子だけを返す'),
  page_size: pageSize(),
  page_token: pageTokenOf('subject_id, depth and parent_detail_id'),
})
export const RevenueDetailList = z.strictObject({ details: z.array(RevenueDetail).describe('深さ・番号の順'), next_page_token: nextPageToken })

export const RevenueSubjectSearchInput = searchInputFor(REVENUE.subjects)
export const RevenueDetailSearchInput = searchInputFor(REVENUE.details)
export const RevenueSubjectSearchOutput = z.strictObject({ subjects: z.array(RevenueSubject), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })
export const RevenueDetailSearchOutput = z.strictObject({ details: z.array(RevenueDetail), next_page_token: nextPageToken, origins: z.array(FiscalOrigin).describe(ORIGINS_HELP) })

export const REVENUE_SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, kan_name: { eq: ['特別区税'] }, level: { eq: ['kou'] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

export const REVENUE_DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, kan_name: { eq: ['特別区税'] }, depth: { eq: [1] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const FILTER_NAMES =
  'Rows carry only their own values and the id of their parent (revenue_id on a subject, subject_id on a detail); read the municipality, fiscal year, document kind and account from get_revenue, and the kan and kou a row belongs to from its parent subjects. ' +
  'where can still filter by those parent values: jurisdiction_code, account_name, account_kind, and the printed kan, kou and moku the row belongs to (kan_code, kan_name, kou_code, kou_name, moku_code, moku_name). '

const CATEGORY =
  'category is a Fudoki judgment that groups kan of municipal general accounts: local_tax (local taxes), general_grant (money distributed by the national and prefectural governments without a set purpose: shared taxes, grants and 地方交付税), ' +
  'specific_grant (national and prefectural disbursements for set purposes), borrowing and other. '

const listDescription =
  'List what Fudoki covers for revenue (歳入): one revenue per municipality, fiscal year, document kind and account, with its total and sources. ' +
  'jurisdiction_code is required: the municipality (six digits; resolve names with list_jurisdictions), or "-" for every municipality; an unknown municipality is NOT_FOUND. Filter further by fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 (maximum 1000). ' +
  'Use list_revenue_subjects with revenue_id to read its kan, kou and moku. ' +
  COVERAGE

const listSubjectsDescription =
  'List the subjects of one revenue: 款 (level "kan"), 項 ("kou") and 目 ("moku"), in printed number order. Filter level "kan" for the top, or parent_subject_id for the children of one subject. ' +
  'Kan add up to total_yen; so do subjects with is_leaf true. Never mix parents and children. ' +
  CATEGORY +
  'Use list_revenue_details with subject_id for the 節 below a subject.'

const listDetailsDescription =
  'List the details printed below one revenue subject: 節 (e.g. 現年課税分・滞納繰越分 under a tax 目) and the lines printed below them, ordered by depth and printed number. ' +
  'Revenue 節 classify kinds of income and are not the statutory expenditure setsu. Details with depth 1 add up to the subject amount (except rows without a printed amount). Never mix depths. Filter parent_detail_id for the children of one detail.'

const searchSubjectsDescription =
  'Search revenue subjects across municipalities and years: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level: "kan", "kou" or "moku"), e.g. the 項 of a local-tax kan such as 特別区民税 or 市民税・固定資産税. ' +
  'Text filters match printed names (name, kan_name, kou_name, moku_name). ' +
  CATEGORY +
  FILTER_NAMES +
  INPUT_HELP +
  ' Adding amounts: kan of one municipality, year, document kind and account add up to total revenue; so do subjects with is_leaf = true. Never mix parents and children. ' +
  COVERAGE

const searchDetailsDescription =
  'Search revenue details across municipalities and years: items printed below a revenue subject (mostly 目), such as 節 and the lines printed below them. ' +
  'Revenue 節 classify kinds of income and are not the statutory expenditure setsu. ' +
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
    description: listDescription,
    input: RevenueListInput,
    output: RevenueList,
    run: async (ctx: Ctx, input: z.output<typeof RevenueListInput>) => {
      const r = await listRevenueRoots(ctx, input)
      return { revenues: r.rows.map(toRevenue), next_page_token: r.next_page_token }
    },
  },
  get: {
    name: 'get_revenue',
    title: 'Get revenue',
    description: 'Return one revenue by revenue_id: its municipality, fiscal year, document kind, account, total and sources.',
    input: z.strictObject({ revenue_id: RevenueId }),
    output: Revenue,
    run: async (ctx: Ctx, input: { revenue_id: string }) => toRevenue(await getRoot(ctx, REVENUE, input.revenue_id)),
  },
  listSubjects: {
    name: 'list_revenue_subjects',
    title: 'List revenue subjects (kan, kou, moku)',
    description: listSubjectsDescription,
    input: RevenueSubjectListInput,
    output: RevenueSubjectList,
    run: async (ctx: Ctx, { revenue_id, page_size, page_token, ...filter }: z.output<typeof RevenueSubjectListInput>) => {
      const r = await listSubjects(ctx, REVENUE, revenue_id, filter, { page_size, page_token })
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token }
    },
  },
  getSubject: {
    name: 'get_revenue_subject',
    title: 'Get revenue subject',
    description: 'Return one revenue subject (款・項・目) by subject_id, with its revenue_id, parent_subject_id, print location and origin_id.',
    input: z.strictObject({ subject_id: RevenueSubjectId }),
    output: RevenueSubject,
    run: async (ctx: Ctx, input: { subject_id: string }) => toRevenueSubject(await getSubject(ctx, REVENUE, input.subject_id)),
  },
  listDetails: {
    name: 'list_revenue_details',
    title: 'List revenue details (setsu)',
    description: listDetailsDescription,
    input: RevenueDetailListInput,
    output: RevenueDetailList,
    run: async (ctx: Ctx, { subject_id, page_size, page_token, ...filter }: z.output<typeof RevenueDetailListInput>) => {
      const r = await listDetails(ctx, REVENUE, subject_id, filter, { page_size, page_token })
      return { details: details(r.rows), next_page_token: r.next_page_token }
    },
  },
  getDetail: {
    name: 'get_revenue_detail',
    title: 'Get revenue detail',
    description: 'Return one revenue detail by detail_id, with the subject_id it sits under, its print location and origin_id.',
    input: z.strictObject({ detail_id: RevenueDetailId }),
    output: RevenueDetail,
    run: async (ctx: Ctx, input: { detail_id: string }) => toRevenueDetail(await getDetail(ctx, REVENUE, input.detail_id)),
  },
  searchSubjects: {
    name: 'search_revenue_subjects',
    title: 'Search revenue subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: RevenueSubjectSearchInput,
    output: RevenueSubjectSearchOutput,
    run: async (ctx: Ctx, input: z.output<typeof RevenueSubjectSearchInput>) => {
      const r = await searchLines(ctx, REVENUE, 'subjects', input)
      return { subjects: subjects(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
  searchDetails: {
    name: 'search_revenue_details',
    title: 'Search revenue details (setsu)',
    description: searchDetailsDescription,
    input: RevenueDetailSearchInput,
    output: RevenueDetailSearchOutput,
    run: async (ctx: Ctx, input: z.output<typeof RevenueDetailSearchInput>) => {
      const r = await searchLines(ctx, REVENUE, 'details', input)
      return { details: details(r.rows), next_page_token: r.next_page_token, origins: r.origins }
    },
  },
} satisfies Record<string, Tool>
