import { z } from 'zod'
import { DocumentKind, DEFAULT_PAGE_SIZE, MAX_SEARCH_BINDS, MAX_EQ_VALUES, MAX_PAGE_OFFSET, MAX_ORDER_KEYS, MAX_PAGE_SIZE, MAX_TEXT_LENGTH, MAX_YEARS } from './domain'
import type { ColumnSpec, FiscalTable } from './repository/columns'
import type { Ctx } from './repository/db'
import { countBinds, REQUIRED_COLUMNS } from './repository/search'

export type { Ctx }

export interface Tool {
  name: string
  title: string
  summary: string
  description: string
  input: z.ZodObject
  body?: { schema: z.ZodType; example: object }
  output: z.ZodType
  suggests?: boolean
  run(ctx: Ctx, input: Record<string, unknown>): Promise<unknown>
}

export const NEXT_PAGE_TOKEN_HELP = `次のページの token。最後のページなら null。${MAX_PAGE_OFFSET} 件目より先の token を渡すと INVALID_ARGUMENT になるので、条件を絞って問い合わせる。`

export const nextPageToken = z.string().nullable().describe(NEXT_PAGE_TOKEN_HELP)

export const pageTokenOf = (keep: string) =>
  z
    .string()
    .max(512)
    .regex(/^[A-Za-z0-9_-]*$/, 'page_token の形式が不正です')
    .optional()
    .describe(`next_page_token from the previous response. Keep ${keep} unchanged.`)

const pageSizeDescription = (max: number, def: number, what = 'results') => `Number of ${what} per page (default ${def}). Values above ${max} are treated as ${max}.`
export const pageSize = (max = MAX_PAGE_SIZE, def = DEFAULT_PAGE_SIZE, what?: string) =>
  z.int().min(1).default(def).transform((v) => Math.min(v, max)).describe(pageSizeDescription(max, def, what))

const oneOrMore = (o: object) => Object.values(o).some((v) => v !== undefined)
const KEYS_MESSAGE = '条件のキーが1つ以上必要です'

const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/
const text = z.string().max(MAX_TEXT_LENGTH).regex(NO_CONTROL, '制御文字は使えません')
const strings = z.array(text).min(1).max(MAX_EQ_VALUES)
const part = text.min(1)
const ints = z.array(z.int()).min(1).max(MAX_EQ_VALUES)

const stringCondition = z
  .strictObject({
    eq: strings.optional().describe('Equal to any value (OR)'),
    not_eq: strings.optional().describe('Not equal to any listed value'),
    prefix: part.optional().describe('Starts with'),
    suffix: part.optional().describe('Ends with'),
    contains: part.optional().describe('Contains'),
    is_null: z.boolean().optional().describe('true matches NULL; false matches non-NULL'),
  })
  .refine(oneOrMore, KEYS_MESSAGE)
  .meta({ id: 'StringCondition' })

const integerCondition = z
  .strictObject({
    eq: ints.optional(),
    not_eq: ints.optional(),
    min: z.int().optional().describe('Inclusive minimum'),
    max: z.int().optional().describe('Inclusive maximum'),
    is_null: z.boolean().optional(),
  })
  .refine(oneOrMore, KEYS_MESSAGE)
  .meta({ id: 'IntegerCondition' })

const numberCondition = z
  .strictObject({
    min: z.number().optional().describe('Inclusive minimum'),
    max: z.number().optional().describe('Inclusive maximum'),
    is_null: z.boolean().optional(),
  })
  .refine(oneOrMore, KEYS_MESSAGE)
  .meta({ id: 'NumberCondition' })

const booleanCondition = z.strictObject({ eq: z.boolean() }).meta({ id: 'BooleanCondition' })

const codeCondition = (values: [string, ...string[]]) => {
  const codes = z.array(z.enum(values)).min(1).max(MAX_EQ_VALUES)
  return z
    .strictObject({
      eq: codes.optional().describe('Equal to any code (OR)'),
      not_eq: codes.optional().describe('Not equal to any listed code'),
      is_null: z.boolean().optional().describe('true matches NULL; false matches non-NULL'),
    })
    .refine(oneOrMore, KEYS_MESSAGE)
}

export const conditionOf = (type: ColumnSpec['type'], values?: ColumnSpec['values']) =>
  type === 'string' && values?.length
    ? codeCondition(values.map(String) as [string, ...string[]])
    : type === 'string'
    ? stringCondition
    : type === 'integer'
      ? integerCondition
      : type === 'number'
        ? numberCondition
        : booleanCondition

const DOCUMENT_KIND_INPUT = DocumentKind.describe('Required document kind: settlement (executed expenditure) or initial (initial budget). One query never mixes amounts with different meanings.')

const SORT_KEY_IDS: Record<FiscalTable['kind'], string> = {
  subjects: 'ExpenditureSubjectSortKey',
  details: 'ExpenditureDetailSortKey',
  revenue_subjects: 'RevenueSubjectSortKey',
  revenue_details: 'RevenueDetailSortKey',
  evaluation_sheets: 'EvaluationSheetSortKey',
  project_years: 'ProjectYearSortKey',
}

type SortKey = z.ZodEnum<Record<string, string>>

const sortKeys = new Map<FiscalTable['kind'], SortKey>()
const sortKeyOf = (t: FiscalTable): SortKey => {
  const found = sortKeys.get(t.kind)
  if (found) return found
  const names = (t.sortColumns ?? t.columns.filter((c) => c.type !== 'boolean' && c.name !== 'document_kind').map((c) => c.name)) as [string, ...string[]]
  const description = t.sortColumns ? 'Columns that order_by accepts: the amounts.' : 'Columns that order_by accepts: the where columns except booleans.'
  const key = z.enum(names).meta({ id: SORT_KEY_IDS[t.kind], description })
  sortKeys.set(t.kind, key)
  return key
}

function searchShape(t: FiscalTable) {
  const whereSchema = z.strictObject(
    Object.fromEntries(
      [
        ...t.columns.filter((c) => !REQUIRED_COLUMNS.has(c.name)).map((c) => [c.name, conditionOf(c.type, c.values)] as const),
        ...(t.links ?? []).map((l) => [l.name, stringCondition] as const),
      ].map(([name, condition]) => [name, condition.optional()])
    )
  )
  return {
    fiscal_year: z
      .strictObject({
        min: z.int().min(1).max(9999),
        max: z.int().min(1).max(9999),
      })
      .describe(`Required fiscal year range in Gregorian years, spanning at most ${MAX_YEARS} years (max - min <= ${MAX_YEARS - 1}).`),
    where: whereSchema.optional().describe('Conditions per column, combined with AND.'),
    order_by: z
      .array(
        z.strictObject({
          column: sortKeyOf(t),
          desc: z.boolean().optional(),
        })
      )
      .max(t.sortColumns ? 1 : MAX_ORDER_KEYS)
      .optional()
      .describe(t.sortColumns ? `Sort by one amount; rows without that amount come last. Without order_by, rows come in ${t.primaryKey} order, which has no meaning.` : `Sort order; ${t.primaryKey} is appended as a tie breaker.`),
    page_size: pageSize(),
    page_token: z.string().max(512).regex(/^[A-Za-z0-9_-]*$/, 'page_token の形式が不正です').optional().describe('next_page_token from the previous response. Keep all input except page_size unchanged.'),
  }
}

type ShapeValue = { fiscal_year: { min: number; max: number }; where?: Record<string, unknown>; order_by?: { column: string }[] }

function checkSearch(v: ShapeValue, ctx: z.RefinementCtx) {
  if (v.fiscal_year.max < v.fiscal_year.min)
    ctx.addIssue({ code: 'custom', path: ['fiscal_year'], message: 'fiscal_year は max >= min にしてください' })
  else if (v.fiscal_year.max - v.fiscal_year.min + 1 > MAX_YEARS)
    ctx.addIssue({ code: 'custom', path: ['fiscal_year'], message: `fiscal_year は ${MAX_YEARS} 年以内にしてください` })
  const binds = countBinds(v.fiscal_year, v.where as Record<string, Record<string, unknown> | undefined> | undefined)
  if (binds > MAX_SEARCH_BINDS)
    ctx.addIssue({ code: 'custom', path: ['where'], message: `資料区分・年と条件の値の合計は ${MAX_SEARCH_BINDS} 個までです（今 ${binds} 個）` })
  const seen = new Set<string>()
  for (const k of v.order_by ?? []) {
    if (seen.has(k.column)) ctx.addIssue({ code: 'custom', path: ['order_by'], message: `order_by に同じ列が複数あります: ${k.column}` })
    seen.add(k.column)
  }
}

export function searchInputFor<S extends z.ZodRawShape = {}>(t: FiscalTable, extra?: S) {
  return z.strictObject({ ...(extra as S), document_kind: DOCUMENT_KIND_INPUT, ...searchShape(t) }).superRefine(checkSearch as (v: unknown, ctx: z.RefinementCtx) => void)
}

export function yearSearchInputFor<S extends z.ZodRawShape = {}>(t: FiscalTable, extra?: S) {
  return z.strictObject({ ...(extra as S), ...searchShape(t) }).superRefine(checkSearch as (v: unknown, ctx: z.RefinementCtx) => void)
}

export function yearCountInputFor<S extends z.ZodRawShape = {}>(t: FiscalTable, extra?: S) {
  const { order_by: _order, page_size: _size, page_token: _token, ...shape } = searchShape(t)
  return z.strictObject({ ...(extra as S), ...shape }).superRefine(checkSearch as (v: unknown, ctx: z.RefinementCtx) => void)
}

export const INPUT_HELP =
  `Required: document_kind ("settlement" = executed amounts, "initial" = initial budget; never add the two) and fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_EQ_VALUES} values, eq is OR), prefix/suffix/contains, is_null; code columns (level, breakdown, category, amount_phase, direction_code…) eq/not_eq/is_null with the listed codes only; integers eq/not_eq/min/max/is_null; numbers min/max/is_null; booleans eq. ` +
  `There is no cross-column OR or NOT; run separate queries. Years plus condition values are limited to ${MAX_SEARCH_BINDS} in total. Column meanings are in the output schema descriptions.`
