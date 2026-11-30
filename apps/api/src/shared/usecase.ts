// 操作（usecase）の共通の部品: 操作の型（Tool）、ページの入力、検索の入力の schema と説明。
// 各集約の usecase.ts が操作を定義し、MCP（root の tools.ts）・REST（各集約の routes.ts）・web の内部の RPC（root の web-ops.ts）が同じ操作を呼ぶ。
import { z } from 'zod'
import { DEFAULT_PAGE_SIZE, MAX_BINDS, MAX_LIST, MAX_OFFSET, MAX_ORDER_KEYS, MAX_PAGE_SIZE, MAX_TEXT, MAX_YEARS } from './domain'
import { DOCUMENT_KINDS, type ColumnSpec, type FiscalTable } from './repository/columns'
import type { Ctx } from './repository/db'
import { countBinds, REQUIRED_COLUMNS } from './repository/search'

export type { Ctx }

export interface Tool {
  name: string
  /** MCP の tool の title（英語） */
  title: string
  /** MCP の tool の description。REST の route の description にも同じ文を使う */
  description: string
  input: z.ZodObject
  output: z.ZodType
  /** MCP Apps の View（render_expenditure_view）で描けるか */
  view?: boolean
  run(ctx: Ctx, input: Record<string, unknown>): Promise<unknown>
}

// --- ページの入力と出力 ---

export const NEXT_PAGE_TOKEN_HELP = `次のページの token。無ければ null。位置は ${MAX_OFFSET} 件目までで、それ以上は null になるので、条件を絞って問い合わせる。`

export const nextPageToken = z.string().nullable().describe(NEXT_PAGE_TOKEN_HELP)

export const pageTokenOf = (keep: string) =>
  z
    .string()
    .max(512)
    .regex(/^[A-Za-z0-9_-]*$/, 'page_token の形式が不正です')
    .optional()
    .describe(`next_page_token from the previous response. Keep ${keep} unchanged.`)

export const pageSizeDescription = (max: number, def: number, what = 'results') => `Number of ${what} per page (1–${max}; default ${def}).`
/** MCP は型を強制しない整数、REST の query は文字列から整数にする */
export const pageSize = (max = MAX_PAGE_SIZE, def = DEFAULT_PAGE_SIZE, what?: string) =>
  z.int().min(1).max(max).default(def).describe(pageSizeDescription(max, def, what))


// --- 検索の入力（where・order_by の列は表の列） ---

const oneOrMore = (o: object) => Object.values(o).some((v) => v !== undefined)
const KEYS_MESSAGE = '条件のキーが1つ以上必要です'

// NUL を含む制御文字は拒否する（GLOB は NUL 以降を無視して意図しない一致になる）
const NO_CONTROL = /^[^\u0000-\u001f\u007f]*$/
const text = z.string().max(MAX_TEXT).regex(NO_CONTROL, '制御文字は使えません')
const strings = z.array(text).min(1).max(MAX_LIST)
const part = text.min(1)
const ints = z.array(z.int()).min(1).max(MAX_LIST)

// meta の id で、33 列に同じ条件の schema が繰り返し出ないよう $defs に一度だけ出す（tools/list を小さくする）。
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

export const conditionOf = (type: ColumnSpec['type']) =>
  type === 'string'
    ? stringCondition
    : type === 'integer'
      ? integerCondition
      : type === 'number'
        ? numberCondition
        : booleanCondition

const DOCUMENT_KIND_INPUT = z
  .enum(DOCUMENT_KINDS)
  .describe('Required document kind: settlement (executed expenditure) or initial (initial budget). One query never mixes amounts with different meanings.')

/** 検索の入力の共通の項目。where・order_by の列は表の列（必須の列を除く）。 */
function searchShape(t: FiscalTable) {
  const columnNames = t.columns.map((c) => c.name).filter((n) => n !== 'document_kind') as [string, ...string[]]
  const whereSchema = z.strictObject(
    Object.fromEntries(
      t.columns.filter((c) => !REQUIRED_COLUMNS.has(c.name)).map((c) => [c.name, conditionOf(c.type).optional()])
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
          column: z.enum(columnNames),
          desc: z.boolean().optional(),
        })
      )
      .max(MAX_ORDER_KEYS)
      .optional()
      .describe(`Sort order; ${t.primaryKey} is appended as a tie breaker.`),
    page_size: z.int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE).describe('Number of results per page.'),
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
  if (binds > MAX_BINDS)
    ctx.addIssue({ code: 'custom', path: ['where'], message: `資料区分・年と条件の値の合計は ${MAX_BINDS} 個までです（今 ${binds} 個）` })
  const seen = new Set<string>()
  for (const k of v.order_by ?? []) {
    if (seen.has(k.column)) ctx.addIssue({ code: 'custom', path: ['order_by'], message: `order_by に同じ列が複数あります: ${k.column}` })
    seen.add(k.column)
  }
}

/** 歳出の表の検索の入力（資料区分と年度が必須） */
export function searchInputFor(t: FiscalTable) {
  return z.strictObject({ document_kind: DOCUMENT_KIND_INPUT, ...searchShape(t) }).superRefine(checkSearch)
}

/** 資料区分の無い表（評価シート）の検索の入力（年度が必須） */
export function yearSearchInputFor(t: FiscalTable) {
  return z.strictObject(searchShape(t)).superRefine(checkSearch)
}

/** 資料区分の無い表の検索の入力に、表の列ではない絞り込み（別の表を引くもの）を足す */
export function yearSearchInputWith<E extends z.ZodRawShape>(t: FiscalTable, extra: E) {
  return z.strictObject({ ...searchShape(t), ...extra }).superRefine((v, ctx) => checkSearch(v as ShapeValue, ctx))
}

export type SearchInput = z.output<ReturnType<typeof yearSearchInputFor>> & { document_kind?: string }

/** 歳出・歳入の科目・内訳の検索の入力の説明 */
export const INPUT_HELP =
  `Required: document_kind ("settlement" = executed amounts, "initial" = initial budget; never add the two) and fiscal_year {min, max} in Gregorian years (at most ${MAX_YEARS} years). ` +
  `where takes one condition per column, combined with AND: strings eq/not_eq (up to ${MAX_LIST} values, eq is OR), prefix/suffix/contains, is_null; integers eq/not_eq/min/max/is_null; numbers min/max/is_null; booleans eq. ` +
  `There is no cross-column OR or NOT; run separate queries. Years plus condition values are limited to ${MAX_BINDS} in total. Column meanings are in the output schema descriptions.`
