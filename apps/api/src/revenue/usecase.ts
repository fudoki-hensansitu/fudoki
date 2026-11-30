// 歳入の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { DocumentKind, FiscalYear, JurisdictionCode } from '../shared/domain'
import { REVENUE_DETAIL_TABLE, REVENUE_SUBJECT_TABLE } from '../shared/repository/columns'
import { OriginRow } from '../shared/repository/origin'
import { INPUT_HELP, nextPageToken, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { Revenue } from './domain'
import { getRevenue, getRevenueLine, RevenueDetailRow, RevenueLocationRow, RevenueSubjectRow, searchRevenueDetails, searchRevenueSubjects } from './repository'

export const RevenueInput = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  fiscal_year: FiscalYear.optional().describe('Only this fiscal year (Gregorian). All covered years when omitted.'),
  document_kind: DocumentKind.optional().describe('Only this document kind. Never add initial and settlement amounts.'),
  account_kind: z.string().max(50).optional().describe('Only this account kind (e.g. "一般会計"). All accounts when omitted.'),
})

/** REST の query（文字列で届く年度を数にする） */
export const RevenueQuery = RevenueInput.extend({
  fiscal_year: z.coerce.number().int().min(1900).max(2200).optional().describe(RevenueInput.shape.fiscal_year.description ?? ''),
})

export const RevenueOutput = z.strictObject({
  revenues: z.array(Revenue).describe('Newest fiscal year first; the general account first within a document'),
})
export type RevenueOutput = z.infer<typeof RevenueOutput>
export type RevenueInput = z.infer<typeof RevenueInput>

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

export const RevenueLineId = z.string().regex(/^[0-9a-f]{64}$/).describe('subject_id from a revenue search response (64 lowercase hexadecimal characters).')
export const RevenueLineInput = z.strictObject({ line_id: RevenueLineId })
export type RevenueLineInput = z.infer<typeof RevenueLineInput>

/** 歳入の科目と、その子の科目（款なら項、項なら目） */
export const RevenueLineOutput = z.strictObject({
  line: RevenueSubjectRow,
  child_subjects: z.array(RevenueSubjectRow).describe('子の科目（款なら項、項なら目）。ページを切らずに返す。'),
  locations: z.array(RevenueLocationRow).describe('行と子の科目が印字された位置。subject_id を line_id で引く。'),
  origins: z.array(OriginRow).describe('行と子の科目が印字された出典。'),
})
export type RevenueLineOutput = z.infer<typeof RevenueLineOutput>


const getRevenueDescription =
  'Get revenue (歳入) of one municipality: for each document (fiscal year, document kind) and account, the total and the kan (款) with printed amounts. ' +
  'Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Never add initial and settlement amounts. The kan add up to total_yen. ' +
  'category is a Fudoki judgment that groups kan of municipal general accounts: local taxes (まちの税), money distributed by the national and prefectural governments without a set purpose (国・都道府県から配られるお金: shared taxes, grants and 地方交付税), ' +
  'national and prefectural disbursements for set purposes (国・都道府県の支出金), borrowing (借入れ) and other. Use list_jurisdictions to find the six-digit code first. ' +
  'Revenue is covered for fewer municipalities than expenditure; an empty list means not covered, not zero.'

export const REVENUE_SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'initial',
  fiscal_year: { min: 2026, max: 2026 },
  where: { jurisdiction_code: { eq: ['131091'] }, kan_name: { eq: ['特別区税'] }, level: { eq: ['項'] } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const searchSubjectsDescription =
  'Search revenue subjects: 款/kan, 項/kou and 目/moku printed in budget and settlement documents (level column), e.g. the 項 of a local-tax kan such as 特別区民税 or 市民税・固定資産税. ' +
  'Settlement amounts are received amounts (収入済額); initial amounts are the initial budget. Text filters match printed names (name, kan_name, kou_name, moku_name); category is the Fudoki revenue category of the kan (see get_revenue). ' +
  INPUT_HELP +
  ' Adding amounts: rows with level "款" of one municipality, year, document kind and account add up to total revenue; so do rows with is_leaf = true. Never mix parents and children. ' +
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
  'Return one revenue subject (款/項/目) by id with its child subjects (項 below a 款, 目 below a 項), print locations and sources. Child subjects add up to the subject amount.'

export const revenueTools = {
  get: {
    name: 'get_revenue',
    title: 'Revenue by kan',
    description: getRevenueDescription,
    input: RevenueInput,
    output: RevenueOutput,
    run: (ctx: Ctx, input: RevenueInput) => getRevenue(ctx, input),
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
    title: 'Revenue subject with its children',
    description: getLineDescription,
    input: RevenueLineInput,
    output: RevenueLineOutput,
    run: (ctx: Ctx, input: RevenueLineInput) => getRevenueLine(ctx, input),
  },
} satisfies Record<string, Tool>
