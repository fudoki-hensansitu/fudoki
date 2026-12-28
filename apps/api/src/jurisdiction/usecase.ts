import { z } from 'zod'
import { idsOf } from '../shared/domain'
import { nextPageToken, pageSize, pageTokenOf, type Ctx, type Tool } from '../shared/usecase'
import { DEFAULT_JURISDICTION_PAGE_SIZE, MAX_JURISDICTION_PAGE_SIZE } from './domain'
import { getJurisdiction, JurisdictionName, JurisdictionRow, listJurisdictions } from './repository'

export const JurisdictionList = z.strictObject({
  jurisdictions: z.array(JurisdictionRow).describe('自治体コードの昇順。名前で絞るときは、名前がその語で始まる自治体が先。'),
  next_page_token: nextPageToken,
})

const MAX_NAME = 50

const filters = {
  display_name: z
    .string()
    .max(MAX_NAME)
    .regex(/^[^\u0000-\u001f\u007f]*$/, '制御文字は使えません')
    .optional()
    .describe('Partial municipality name (e.g. "武蔵野市", "府中"), compared after NFKC normalization. Also matches every municipality whose prefecture name starts with it (e.g. "東京" returns Tokyo and its municipalities). All matching municipalities are returned; distinguish them using prefecture_name and name.'),
  code: z
    .string()
    .regex(/^[0-9]{5,6}$/, 'code は5桁か6桁の数字です')
    .optional()
    .describe('Japanese local government code: six digits including the check digit, or five digits without it.'),
  slug: z
    .string()
    .max(MAX_NAME)
    .regex(/^[a-z]+(-[a-z]+)*$/, 'slug は小文字のローマ字です（例: nakano）')
    .optional()
    .describe('Romanized municipality name (e.g. "nakano" for 中野区), exact match. Municipalities in different prefectures can share a slug, and a prefecture can share one with a municipality; distinguish them using prefecture_slug and name.'),
  prefecture_code: z
    .string()
    .regex(/^[0-9]{2}$/, 'prefecture_code は2桁の数字です')
    .optional()
    .describe('Two-digit prefecture code (e.g. "13" for Tokyo). Returns the prefecture itself and its municipalities.'),
  page_token: pageTokenOf('display_name, code, slug and prefecture_code'),
}

export const ListInputSchema = z.strictObject({ ...filters, page_size: pageSize(MAX_JURISDICTION_PAGE_SIZE, DEFAULT_JURISDICTION_PAGE_SIZE, 'municipalities') })

const listDescription =
  'List municipalities with their resource name (jurisdictions/{jurisdiction_code}, six digits), display name, slug and prefecture. Use it to resolve a municipality name or a five-digit code to the jurisdiction name that every other tool takes as parent (e.g. parent "jurisdictions/132039" for list_expenditures). ' +
  'This is a list of names, not of coverage: a municipality listed here may have no budget or settlement, and some have no data of any kind. ' +
  'To answer which municipalities can be looked up, do not use this list; call the list tool of each kind of data with parent "jurisdictions/-": list_expenditures and list_revenues (budgets and settlements; account_name "一般会計" keeps the list short) and list_evaluations (project evaluation sheets). Council minutes are checked one municipality at a time with list_assembly_meetings. ' +
  'Filter by partial municipality name (display_name), a five- or six-digit code, a slug, or a prefecture code; all filters are combined with AND. Results are ordered by jurisdiction code; with a name filter, names starting with it come first. Pages default to 20 municipalities (maximum 100); follow next_page_token for more.'

export const jurisdictionTools = {
  list: {
    name: 'list_jurisdictions',
    title: 'List municipalities',
    summary: '自治体の一覧',
    description: listDescription,
    input: ListInputSchema,
    output: JurisdictionList,
    run: (ctx: Ctx, input: z.output<typeof ListInputSchema>) => listJurisdictions(ctx, input),
  },
  get: {
    name: 'get_jurisdiction',
    title: 'Get municipality',
    summary: '自治体を取得する',
    description: 'Return one municipality by name (jurisdictions/{jurisdiction_code}, six digits).',
    input: z.strictObject({ name: JurisdictionName }),
    output: JurisdictionRow,
    run: (ctx: Ctx, input: { name: string }) => getJurisdiction(ctx, idsOf('jurisdiction', input.name)[0]),
  },
} satisfies Record<string, Tool>
