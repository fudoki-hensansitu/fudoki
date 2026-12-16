import { z } from 'zod'
import { DocumentKind, FiscalYear, JurisdictionCode, Location } from '../shared/domain'
import { DETAIL_TABLE, SUBJECT_TABLE } from './repository'
import { OriginRow } from '../shared/repository/origin'
import { INPUT_HELP, nestLocations, nextPageToken, pageSize, pageTokenOf, searchInputFor, type Ctx, type Tool } from '../shared/usecase'
import { AccountName, COFOG_DIVISIONS, DEFAULT_EXPENDITURE_PAGE_SIZE, Expenditure, MAX_EXPENDITURE_PAGE_SIZE, UNCOVERED_SOURCES } from './domain'
import { DetailRow, getLine, type ExpenditureTotals, listExpenditures, searchDetails, searchSubjects, detailShape, subjectShape, SubjectRow } from './repository'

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

export const Line = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('subject'), ...subjectShape }),
  z.strictObject({ kind: z.literal('detail'), ...detailShape }),
])
export const LineOutput = z.strictObject({
  line: Line.describe('kind が subject なら科目、detail なら内訳。'),
  child_subjects: z.array(SubjectRow).describe('子の科目（款なら項、項なら目）。内訳なら空。ページを切らずに返す。'),
  details: z
    .array(DetailRow)
    .describe('科目なら直下の内訳（depth = 1）、内訳なら子の内訳。breakdown の順（other・project・setsu）に並ぶ。breakdown の違う内訳を同じ金額に混ぜて足さない。'),
  next_page_token: nextPageToken.describe('details の次のページの token。無ければ null。'),
  locations: z.array(Location).describe(LOCATIONS_HELP),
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
  account_name: AccountName,
  page_size: pageSize(MAX_EXPENDITURE_PAGE_SIZE, DEFAULT_EXPENDITURE_PAGE_SIZE, 'expenditures'),
  page_token: pageTokenOf('jurisdiction_code, fiscal_year, document_kind and account_name'),
})
export type ExpenditureListInput = z.output<typeof ExpenditureListInput>
export const ExpenditureList = z.strictObject({
  expenditures: z.array(Expenditure).describe('自治体コード・年度・資料区分の順。同じ資料は一般会計が先。'),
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

const searchSubjectsDescription =
  'Search expenditure subjects: 款 (kan), 項 (kou) and 目 (moku) printed in budget and settlement documents (level column: "kan", "kou" or "moku"). ' +
  'For comparisons across municipalities or years, filter level to "moku" (or use cofog_code), then use get_expenditure_line to see child subjects and the details below a 目. ' +
  'Text filters match printed names (name, kan_name, kou_name, moku_name). ' +
  INPUT_HELP +
  ' Adding amounts: rows with level "kan" of one municipality, year, document kind and account add up to total expenditure. Filtering to one level, or to is_leaf = true (目 and 項 without 目), usually gives the same total but can be smaller where the source prints children short of their parent; do not fill that gap with detail amounts, and never mix parents and children. ' +
  'To compare by COFOG, add 目 rows by cofog_code prefix; an assigned 目 has exactly one code. A 目 with only a division code (e.g. "10") belongs to no group, so do not include it in "10.2*". ' +
  'The sum of all COFOG divisions plus 目 with cofog_status unclassifiable or out_of_scope equals total expenditure.'

const searchDetailsDescription =
  'Search expenditure details: items printed below a subject (mostly 目), such as projects (breakdown "project", 事業), statutory setsu (breakdown "setsu", 節) or other source breakdowns ("other", その他). ' +
  'Filter breakdown "project" with depth 1 to list projects of a 目; department holds the responsible division printed at the end of the name. ' +
  'Narrative body text is not in these tables; if a project name is not printed, search the subject names instead. Narrow by jurisdiction_code when searching names to keep scans small. ' +
  INPUT_HELP +
  ' Adding amounts: rows with the same subject_id, the same breakdown and depth 1 add up to the subject amount (not when the source omits an amount). Never mix breakdowns or depths: project and setsu split the same spending in different ways. Use get_expenditure_line to see deeper items.'

const getLineDescription =
  'Return one expenditure line by id: a subject (款/項/目, kind "subject") or a detail (kind "detail"), with print locations and sources. ' +
  'For a subject, also return its child subjects and the details directly below it (depth 1); for a detail, its child details. Details are ordered by breakdown (other, project, setsu) and paged with page_size and page_token. Sum details only within one breakdown.'

export const LineInputSchema = z.strictObject({
  line_id: LineId,
  page_size: pageSize(),
  page_token: pageTokenOf('line_id'),
})

const expenditureOf = (r: ExpenditureTotals): Expenditure => ({
  expenditure_id: r.expenditure_id,
  jurisdiction_code: r.jurisdiction_code,
  fiscal_year: r.fiscal_year,
  document_kind: r.document_kind,
  amendment_number: r.amendment_number,
  account_name: r.account_name,
  account_kind: r.account_kind,
  total_yen: r.total_yen,
  cofog: [...COFOG_DIVISIONS.map((code) => ({ code, amount_yen: r[`cofog_${code}_yen`] })), { code: 'unclassified' as const, amount_yen: r.cofog_unclassified_yen }],
})

export const expenditureTools = {
  searchSubjects: {
    name: 'search_expenditure_subjects',
    title: 'Search expenditure subjects (kan, kou, moku)',
    description: searchSubjectsDescription,
    input: SubjectSearchInput,
    output: SubjectSearchOutput,
    suggests: true,
    run: (ctx: Ctx, input: z.output<typeof SubjectSearchInput>) => searchSubjects(ctx, input),
  },
  searchDetails: {
    name: 'search_expenditure_details',
    title: 'Search expenditure details (projects, setsu)',
    description: searchDetailsDescription,
    input: DetailSearchInput,
    output: DetailSearchOutput,
    suggests: true,
    run: (ctx: Ctx, input: z.output<typeof DetailSearchInput>) => searchDetails(ctx, input),
  },
  getLine: {
    name: 'get_expenditure_line',
    title: 'Expenditure line with its children',
    description: getLineDescription,
    input: LineInputSchema,
    output: LineOutput,
    suggests: true,
    run: async (ctx: Ctx, input: z.output<typeof LineInputSchema>) => nestLocations(await getLine(ctx, input)),
  },
  list: {
    name: 'list_expenditures',
    title: 'Expenditure coverage and totals',
    description: listDescription,
    input: ExpenditureListInput,
    output: ExpenditureList,
    run: async (ctx: Ctx, input: ExpenditureListInput) => {
      const { expenditures, next_page_token } = await listExpenditures(ctx, input)
      return { expenditures: expenditures.map(expenditureOf), next_page_token, uncovered_sources: UNCOVERED_SOURCES }
    },
  },
} satisfies Record<string, Tool>

