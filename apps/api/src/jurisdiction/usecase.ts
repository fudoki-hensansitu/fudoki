// 自治体の集約の操作。MCP の tool・REST の route（routes.ts）・web の内部の RPC が同じ説明・schema・処理を使う。
import { z } from 'zod'
import { JurisdictionCode } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { DEFAULT_JURISDICTION_PAGE_SIZE, MAX_JURISDICTION_PAGE_SIZE } from './domain'
import { getJurisdiction, JurisdictionRow, listJurisdictions } from './repository'

export const JurisdictionList = z.strictObject({
  jurisdictions: z.array(JurisdictionRow).describe('自治体コードの昇順。名前で絞るときは、名前がその語で始まる自治体が先。'),
  next_page_token: nextPageToken,
})
export type JurisdictionList = z.infer<typeof JurisdictionList>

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
  page_token: pageTokenOf('name, code and prefecture_code'),
}

export const ListInputSchema = z.strictObject({ ...filters, page_size: pageSize(MAX_JURISDICTION_PAGE_SIZE, DEFAULT_JURISDICTION_PAGE_SIZE, 'municipalities') })

const listDescription =
  'List municipality names, six-digit jurisdiction codes and prefectures. Use it to resolve a municipality name or a five-digit code to the six-digit jurisdiction_code that every other tool takes. ' +
  'It does not say what Fudoki covers: use list_expenditures for the covered fiscal years, document kinds and accounts of expenditure, and list_evaluations for project evaluation years. ' +
  'Filter by partial municipality name, a five- or six-digit code, or a prefecture code; all filters are combined with AND. Results are ordered by jurisdiction code; with a name filter, names starting with it come first. Pages default to 20 municipalities (maximum 100); follow next_page_token for more.'

export const jurisdictionTools = {
  list: {
    name: 'list_jurisdictions',
    title: 'List municipalities',
    description: listDescription,
    input: ListInputSchema,
    output: JurisdictionList,
    run: (ctx: Ctx, input: z.output<typeof ListInputSchema>) => listJurisdictions(ctx, input),
  },
  // REST だけ（get_jurisdiction）と web の内部の RPC が使う。MCP の tool には載せない
  get: {
    name: 'get_jurisdiction',
    title: 'Get municipality',
    description: 'Return one municipality by its six-digit code.',
    input: z.strictObject({ jurisdiction_code: JurisdictionCode }),
    output: JurisdictionRow,
    run: (ctx: Ctx, input: { jurisdiction_code: string }) => getJurisdiction(ctx, input.jurisdiction_code),
  },
} satisfies Record<string, Tool>
