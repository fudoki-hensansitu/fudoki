// 自治体の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { DocumentKind, JurisdictionCode } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { DEFAULT_JURISDICTION_PAGE_SIZE, MAX_JURISDICTION_PAGE_SIZE, UNCOVERED_SOURCES } from './domain'
import { getJurisdiction, JurisdictionDetailRow, JurisdictionSummary, listJurisdictions } from './repository'

export const UncoveredSource = z
  .strictObject({ title: z.string(), url: z.string(), description: z.string() })
  .meta({ id: 'UncoveredSource', description: '収録の無い年度で使える、風土記の外の統計の出典。' })

export const UNCOVERED_SOURCES_HELP =
  '収録の無い自治体・年度の決算を見たいときの、風土記の外の統計の出典（どの自治体でも同じ）。風土記はこの数字を取り込まない。' +
  'どれも普通会計の決算で、事業（目）の単位は無く、風土記の一般会計とは範囲が違い合計も一致しない。当初予算と未公表の年度の数字は無い。'

export const JurisdictionList = z.strictObject({
  jurisdictions: z.array(JurisdictionSummary).describe('自治体コードの昇順。'),
  next_page_token: nextPageToken,
  uncovered_sources: z.array(UncoveredSource).describe(UNCOVERED_SOURCES_HELP),
})
export type JurisdictionList = z.infer<typeof JurisdictionList>

/** 1つの自治体（会計ごとの出典まで） */
export const JurisdictionDetail = JurisdictionDetailRow.extend({
  uncovered_sources: z.array(UncoveredSource).describe(UNCOVERED_SOURCES_HELP),
})
export type JurisdictionDetail = z.infer<typeof JurisdictionDetail>


const MAX_NAME = 50

export const filters = {
  name: z
    .string()
    .max(MAX_NAME)
    .regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません')
    .optional()
    .describe('Partial municipality name (e.g. "武蔵野市", "府中"), compared after NFKC normalization. Also matches every municipality whose prefecture name starts with it (e.g. "東京" returns Tokyo and its municipalities). All matching municipalities are returned; distinguish them using prefecture_name and jurisdiction_code.'),
  code: z
    .string()
    .regex(/^[0-9]{5,6}$/, 'code は5桁か6桁の数字です')
    .optional()
    .describe('Japanese local government code: six digits including the check digit, or five digits without it.'),
  prefecture_code: z
    .string()
    .regex(/^[0-9]{2}$/, 'prefecture_code は2桁の数字です')
    .optional()
    .describe('Two-digit prefecture code (e.g. "13" for Tokyo). Returns the prefecture itself and its municipalities.'),
  document_kind: DocumentKind.optional().describe('Only municipalities whose expenditure of this document kind is covered (e.g. "settlement").'),
  page_token: pageTokenOf('name, code, prefecture_code and document_kind'),
}

export const ListInputSchema = z.strictObject({ ...filters, page_size: pageSize(MAX_JURISDICTION_PAGE_SIZE, DEFAULT_JURISDICTION_PAGE_SIZE, 'municipalities') })

const listDescription =
  'List municipality names, six-digit jurisdiction codes, prefectures, and what Fudoki covers: expenditure (fiscal years, document kinds and accounts), project evaluation years (evaluation_id for get_evaluation). ' +
  'Before searching expenditure, use this tool to check the municipality code and whether the years and document kinds you want to compare are covered. ' +
  'Filter by partial municipality name or a five- or six-digit code. Results are ordered by jurisdiction code; with a name filter, names starting with it come first. Pages default to 20 municipalities (maximum 100); follow next_page_token for more. Municipalities without data have empty coverage. ' +
  'When a wanted settlement year is not covered (for example, the municipality has not published its settlement document), do not treat it as zero; point the user to uncovered_sources, which hold official statistics at kan/kou level for the ordinary account (普通会計), not comparable to Fudoki general-account totals. ' +
  'Use returned jurisdiction_code (six digits), fiscal_year, document_kind and account_name directly in search_expenditure_subjects and search_expenditure_details. Search does not accept five-digit codes as matches: resolve the six-digit code here first. All filters are combined with AND.'

export const jurisdictionTools = {
  list: {
    name: 'list_jurisdictions',
    title: 'Municipalities and coverage',
    description: listDescription,
    input: ListInputSchema,
    output: JurisdictionList,
    run: async (ctx: Ctx, input: z.output<typeof ListInputSchema>) => ({ ...(await listJurisdictions(ctx, input)), uncovered_sources: UNCOVERED_SOURCES }),
  },
  // REST だけ（get_jurisdiction）と web の内部の RPC が使う。MCP の tool には載せない
  get: {
    name: 'get_jurisdiction',
    title: 'Municipality and coverage sources',
    description:
      'Return one municipality by its six-digit code with expenditure coverage with the source documents of each account, and project evaluation years.',
    input: z.strictObject({ jurisdiction_code: JurisdictionCode }),
    output: JurisdictionDetail,
    run: async (ctx: Ctx, input: { jurisdiction_code: string }) => ({ ...(await getJurisdiction(ctx, input.jurisdiction_code)), uncovered_sources: UNCOVERED_SOURCES }),
  },
} satisfies Record<string, Tool>
