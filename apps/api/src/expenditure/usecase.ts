// 歳出の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { DocumentKind, FiscalYear, JurisdictionCode, MAX_TEXT } from '../shared/domain'
import { DETAIL_TABLE, SUBJECT_TABLE } from '../shared/repository/columns'
import { originPdf } from '../shared/repository/origin-pdf'
import { OriginRow } from '../shared/repository/origin'
import { INPUT_HELP, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { DEFAULT_EXPENDITURE_PAGE_SIZE, MAX_EXPENDITURE_PAGE_SIZE, UNCOVERED_SOURCES } from './domain'
import { DetailRow, ExpenditureTotals, getLine, listExpenditures, LocationRow, searchDetails, searchSubjects, detailShape, subjectShape, SubjectRow } from './repository'

// --- 入力と出力（docs/prd/aggregate-api/dd.md）。search は表の行のまま平らに返す ---

const ORIGINS_HELP = '結果の行が指す出典。行の origin_id から引く。'
const LOCATIONS_HELP = '結果の行が印字された位置。行の subject_id・detail_id を line_id で引く。'

export const SubjectSearchInput = searchInputFor(SUBJECT_TABLE)
export const DetailSearchInput = searchInputFor(DETAIL_TABLE)

export const SubjectSearchOutput = z.strictObject({
  subjects: z.array(SubjectRow),
  next_page_token: nextPageToken,
  origins: z.array(OriginRow).describe(ORIGINS_HELP),
})
export const DetailSearchOutput = z.strictObject({
  details: z.array(DetailRow),
  next_page_token: nextPageToken,
  origins: z.array(OriginRow).describe(ORIGINS_HELP),
})

export const LineId = z.string().regex(/^[0-9a-f]{64}$/).describe('subject_id or detail_id from a search response (64 lowercase hexadecimal characters).')

/** 歳出の行（科目か内訳）と、その直下。科目なら子の科目と直下（depth = 1）の内訳、内訳なら子の内訳 */
export const Line = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('subject'), ...subjectShape }),
  z.strictObject({ kind: z.literal('detail'), ...detailShape }),
])
export const LineOutput = z.strictObject({
  line: Line.describe('kind が subject なら科目、detail なら内訳。'),
  child_subjects: z.array(SubjectRow).describe('子の科目（款なら項、項なら目）。内訳なら空。ページを切らずに返す。'),
  details: z
    .record(z.string(), z.array(DetailRow))
    .describe('科目なら直下の内訳（depth = 1）、内訳なら子の内訳を breakdown ごとに。breakdown の違う内訳を同じ金額に混ぜて足さない。'),
  next_page_token: nextPageToken.describe('details の次のページの token。無ければ null。'),
  locations: z.array(LocationRow).describe(LOCATIONS_HELP),
  origins: z.array(OriginRow).describe(ORIGINS_HELP),
})
export type LineOutput = z.infer<typeof LineOutput>
export type SubjectSearchOutput = z.infer<typeof SubjectSearchOutput>
export type DetailSearchOutput = z.infer<typeof DetailSearchOutput>


export const UncoveredSource = z
  .strictObject({ title: z.string(), url: z.string(), description: z.string() })
  .meta({ id: 'UncoveredSource', description: '収録の無い年度で使える、風土記の外の統計の出典。' })

export const UNCOVERED_SOURCES_HELP =
  '収録の無い自治体・年度の決算を見たいときの、風土記の外の統計の出典（どの自治体でも同じ）。風土記はこの数字を取り込まない。' +
  'どれも普通会計の決算で、事業（目）の単位は無く、風土記の一般会計とは範囲が違い合計も一致しない。当初予算と未公表の年度の数字は無い。'

export const ExpenditureListInput = z.strictObject({
  jurisdiction_code: JurisdictionCode.optional(),
  fiscal_year: FiscalYear.optional(),
  document_kind: DocumentKind.optional(),
  account_name: z.string().min(1).max(MAX_TEXT).regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません').optional().describe('会計の名前（例: 一般会計）。完全一致。'),
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'expenditures'),
  page_token: pageTokenOf('jurisdiction_code, fiscal_year, document_kind and account_name'),
})
export type ExpenditureListInput = z.output<typeof ExpenditureListInput>
export const ExpenditureList = z.strictObject({
  expenditures: z.array(ExpenditureTotals).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
  next_page_token: nextPageToken,
  uncovered_sources: z.array(UncoveredSource).describe(UNCOVERED_SOURCES_HELP),
})
export type ExpenditureList = z.infer<typeof ExpenditureList>

const listDescription =
  'List what Fudoki covers for expenditure: one row per municipality, fiscal year, document kind (initial budget or settlement) and account, with the total and the amount per COFOG division. ' +
  'Before searching expenditure, use this tool to check whether the years, document kinds and accounts you want to compare are covered. A municipality with no rows has no expenditure covered. ' +
  'Filter by jurisdiction_code (six digits; resolve names with list_jurisdictions), fiscal_year, document_kind and account_name; all filters are combined with AND. Pages default to 100 rows (maximum 1000). ' +
  'When a wanted settlement year is not covered (for example, the municipality has not published its settlement document), do not treat it as zero; point the user to uncovered_sources, which hold official statistics at kan/kou level for the ordinary account (普通会計), not comparable to Fudoki general-account totals. ' +
  'Use returned jurisdiction_code, fiscal_year, document_kind and account_name directly in search_expenditure_subjects and search_expenditure_details.'

export const SUBJECT_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { level: { eq: ['目'] }, cofog_code: { prefix: '10.4' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

export const DETAIL_SEARCH_EXAMPLE = {
  document_kind: 'settlement',
  fiscal_year: { min: 2025, max: 2025 },
  where: { jurisdiction_code: { eq: ['131091'] }, breakdown: { eq: ['事業'] }, depth: { eq: [1] }, name: { contains: '子ども' } },
  order_by: [{ column: 'amount_yen', desc: true }],
  page_size: 50,
}

const searchSubjectsDescription =
  'Search expenditure subjects: 款/kan, 項/kou and 目/moku printed in budget and settlement documents (level column). ' +
  'For comparisons across municipalities or years, filter level to "目" (or use cofog_code), then use get_expenditure_line to see child subjects and the details below a 目. ' +
  'Text filters match printed names (name, kan_name, kou_name, moku_name). ' +
  INPUT_HELP +
  ' Adding amounts: rows with level "款" of one municipality, year, document kind and account add up to total expenditure. Filtering to one level, or to is_leaf = true (目 and 項 without 目), usually gives the same total but can be smaller where the source prints children short of their parent; do not fill that gap with detail amounts, and never mix parents and children. ' +
  'To compare by COFOG, add 目 rows by cofog_code prefix; an assigned 目 has exactly one code. A 目 with only a division code (e.g. "10") belongs to no group, so do not include it in "10.2*". ' +
  'The sum of all COFOG divisions plus 目 with cofog_status unclassifiable or out-of-scope equals total expenditure.'

const searchDetailsDescription =
  'Search expenditure details: items printed below a subject (mostly 目), such as projects (breakdown "事業"), statutory setsu (breakdown "節") or other source breakdowns ("その他"). ' +
  'Filter breakdown "事業" with depth 1 to list projects of a 目; department holds the responsible division printed at the end of the name. ' +
  'Narrative body text is not in these tables; if a project name is not printed, search the subject names instead. Narrow by jurisdiction_code when searching names to keep scans small. ' +
  INPUT_HELP +
  ' Adding amounts: rows with the same subject_id, the same breakdown and depth 1 add up to the subject amount (not when the source omits an amount). Never mix breakdowns or depths: 事業 and 節 split the same spending in different ways. Use get_expenditure_line to see deeper items.'

const getLineDescription =
  'Return one expenditure line by id: a subject (款/項/目, kind "subject") or a detail (kind "detail"), with print locations and sources. ' +
  'For a subject, also return its child subjects and the details directly below it (depth 1); for a detail, its child details. Details are grouped by breakdown (事業・節・その他) and paged with page_size and page_token. Sum details only within one breakdown.'

export const LineInputSchema = z.strictObject({
  line_id: LineId,
  page_size: pageSize(),
  page_token: pageTokenOf('line_id'),
})

export const expenditureTools = {
  searchSubjects: {
    name: 'search_expenditure_subjects',
    title: 'Search expenditure subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: SubjectSearchInput,
    output: SubjectSearchOutput,
    view: true,
    run: (ctx: Ctx, input: z.output<typeof SubjectSearchInput>) => searchSubjects(ctx, input),
  },
  searchDetails: {
    name: 'search_expenditure_details',
    title: 'Search expenditure details (projects, setsu)',
    description: searchDetailsDescription,
    input: DetailSearchInput,
    output: DetailSearchOutput,
    view: true,
    run: (ctx: Ctx, input: z.output<typeof DetailSearchInput>) => searchDetails(ctx, input),
  },
  getLine: {
    name: 'get_expenditure_line',
    title: 'Expenditure line with its children',
    description: getLineDescription,
    input: LineInputSchema,
    output: LineOutput,
    view: true,
    run: (ctx: Ctx, input: z.output<typeof LineInputSchema>) => getLine(ctx, input),
  },
  // 収録の範囲（資料×会計）と、その総額・分野の額。自治体の頁の年度・まち比べ・町の検索もこれから組む
  list: {
    name: 'list_expenditures',
    title: 'Expenditure coverage and totals',
    description: listDescription,
    input: ExpenditureListInput,
    output: ExpenditureList,
    run: async (ctx: Ctx, input: ExpenditureListInput) => ({ ...(await listExpenditures(ctx, input)), uncovered_sources: UNCOVERED_SOURCES }),
  },
} satisfies Record<string, Tool>

/** 出典の PDF を中継する（REST の get_origin_pdf）。URL は利用者から受け取らず、出典の宣言からだけ解決する */
export const originPdfResponse = (ctx: Ctx, request: Request, originId: string) => originPdf(ctx.db, ctx.originPdf, request, originId)
