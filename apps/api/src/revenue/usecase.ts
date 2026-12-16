import { z } from 'zod'
import { DocumentKind, FiscalYear, JurisdictionCode, Location } from '../shared/domain'
import { AccountName, DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE } from '../expenditure/domain'
import { REVENUE_DETAIL_TABLE, REVENUE_SUBJECT_TABLE } from './repository'
import { OriginRow } from '../shared/repository/origin'
import { INPUT_HELP, nestLocations, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { Revenue } from './domain'
import { getRevenueLine, listRevenues, revenueDetailShape, RevenueDetailRow, revenueSubjectShape, RevenueSubjectRow, searchRevenueDetails, searchRevenueSubjects } from './repository'

export const RevenueListInput = z.strictObject({
  jurisdiction_code: JurisdictionCode.optional(),
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'revenues'),
  page_token: pageTokenOf('jurisdiction_code, fiscal_year, document_kind and account_name'),
})
export type RevenueListInput = z.output<typeof RevenueListInput>

export const RevenueList = z.strictObject({
  revenues: z.array(Revenue).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
})
export type RevenueList = z.infer<typeof RevenueList>

export const RevenueSubjectSearchInput = searchInputFor(REVENUE_SUBJECT_TABLE)
export const RevenueSubjectSearchOutput = z.strictObject({
  subjects: z.array(RevenueSubjectRow),
  next_page_token: nextPageToken,
  origins: z.array(OriginRow).describe('結果の行が指す出典。行の origin_id から引く。'),
})
export type RevenueSubjectSearchOutput = z.infer<typeof RevenueSubjectSearchOutput>

export const RevenueDetailSearchInput = searchInputFor(REVENUE_DETAIL_TABLE)
export const RevenueDetailSearchOutput = z.strictObject({
  details: z.array(RevenueDetailRow),
  next_page_token: nextPageToken,
  origins: z.array(OriginRow).describe('結果の行が指す出典。行の origin_id から引く。'),
})
export type RevenueDetailSearchOutput = z.infer<typeof RevenueDetailSearchOutput>

export const RevenueLineId = z.string().regex(/^[0-9a-f]{64}$/).describe('subject_id or detail_id from a revenue search response (64 lowercase hexadecimal characters).')
export const RevenueLineInput = z.strictObject({
  line_id: RevenueLineId,
  page_size: pageSize(),
  page_token: pageTokenOf('line_id'),
})
export type RevenueLineInput = z.output<typeof RevenueLineInput>

export const RevenueLine = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('subject'), ...revenueSubjectShape }),
  z.strictObject({ kind: z.literal('detail'), ...revenueDetailShape }),
])
export const RevenueLineOutput = z.strictObject({
  line: RevenueLine.describe('kind が subject なら科目、detail なら内訳。'),
  child_subjects: z.array(RevenueSubjectRow).describe('子の科目（款なら項、項なら目）。内訳なら空。ページを切らずに返す。'),
  details: z.array(RevenueDetailRow).describe('科目なら直下の内訳（depth = 1）、内訳なら子の内訳。印字の番号の順。'),
  next_page_token: nextPageToken.describe('details の次のページの token。無ければ null。'),
  locations: z.array(Location).describe('結果の行が印字された位置。行の subject_id・detail_id を line_id で引く。'),
  origins: z.array(OriginRow).describe('結果の行が印字された出典。'),
})
export type RevenueLineOutput = z.infer<typeof RevenueLineOutput>

const listDescription =
  'List what Fudoki covers for revenue (歳入): one row per municipality, fiscal year, document kind and account, with the total and the kan (款) with printed amounts. ' +
  'Filter by jurisdiction_code (six digits; resolve names with list_jurisdictions), fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 rows (maximum 1000). ' +
  'Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Never add initial and settlement amounts. The kan add up to total_yen. ' +
  'category is a Fudoki judgment that groups kan of municipal general accounts: local_tax (local taxes), general_grant (money distributed by the national and prefectural governments without a set purpose: shared taxes, grants and 地方交付税), ' +
  'specific_grant (national and prefectural disbursements for set purposes), borrowing and other. ' +
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero.'

export const REVENUE_SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, kan_name: { eq: ['特別区税'] }, level: { eq: ['kou'] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const searchSubjectsDescription =
  'Search revenue subjects: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level column: "kan", "kou" or "moku"), e.g. the 項 of a local-tax kan such as 特別区民税 or 市民税・固定資産税. ' +
  'Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Text filters match printed names (name, kan_name, kou_name, moku_name); category is the Fudoki revenue category of the kan (see list_revenues). ' +
  INPUT_HELP +
  ' Adding amounts: rows with level "kan" of one municipality, year, document kind and account add up to total revenue; so do rows with is_leaf = true. Never mix parents and children. ' +
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero.'

export const REVENUE_DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, kan_name: { eq: ['特別区税'] }, depth: { eq: [1] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const searchDetailsDescription =
  'Search revenue details: items printed below a revenue subject (mostly 目), such as 節 (e.g. 現年課税分・滞納繰越分 under a tax 目) and the lines printed below them. ' +
  'Revenue 節 classify kinds of income and are not the statutory expenditure setsu. Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. ' +
  INPUT_HELP +
  ' Adding amounts: rows with depth = 1 under one subject add up to the subject amount (except rows without a printed amount). Never mix depths. ' +
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero.'

const getLineDescription =
  'Return one revenue line by id: a subject (款/項/目, kind "subject") or a detail (kind "detail"), with print locations and sources. ' +
  'For a subject, also return its child subjects (項 below a 款, 目 below a 項) and the details directly below it (depth 1); for a detail, its child details. Details are paged with page_size and page_token. ' +
  'Child subjects add up to the subject amount; so do details of depth 1 (except rows without a printed amount).'

export const revenueTools = {
  list: {
    name: 'list_revenues',
    title: 'Revenue coverage, totals and kan',
    description: listDescription,
    input: RevenueListInput,
    output: RevenueList,
    run: (ctx: Ctx, input: RevenueListInput) => listRevenues(ctx, input),
  },
  searchSubjects: {
    name: 'search_revenue_subjects',
    title: 'Search revenue subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: RevenueSubjectSearchInput,
    output: RevenueSubjectSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof RevenueSubjectSearchInput>) => searchRevenueSubjects(ctx, input),
  },
  searchDetails: {
    name: 'search_revenue_details',
    title: 'Search revenue details (setsu)',
    description: searchDetailsDescription,
    input: RevenueDetailSearchInput,
    output: RevenueDetailSearchOutput,
    run: (ctx: Ctx, input: z.output<typeof RevenueDetailSearchInput>) => searchRevenueDetails(ctx, input),
  },
  getLine: {
    name: 'get_revenue_line',
    title: 'Revenue line with its children',
    description: getLineDescription,
    input: RevenueLineInput,
    output: RevenueLineOutput,
    run: async (ctx: Ctx, input: RevenueLineInput) => nestLocations(await getRevenueLine(ctx, input)),
  },
} satisfies Record<string, Tool>
