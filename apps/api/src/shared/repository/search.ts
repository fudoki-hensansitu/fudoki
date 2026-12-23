import { invalid, MAX_GLOB_BYTES, MAX_YEARS } from '../domain'
import type { FiscalTable } from './columns'
import type { Ctx } from './db'
import { decodeToken, nextToken } from './paging'

export type SearchQuery = {
  document_kind?: string
  fiscal_year: { min: number; max: number }
  where?: Record<string, Record<string, unknown> | undefined>
  order_by?: { column: string; desc?: boolean }[]
  page_size: number
  page_token?: string
}

type ColumnCondition = Record<string, unknown>

function bindsOf(c: ColumnCondition): number {
  let n = 0
  for (const [key, v] of Object.entries(c)) {
    if (v === undefined || key === 'is_null') continue
    n += Array.isArray(v) ? v.length : 1
  }
  return n
}

export function countBinds(
  fiscalYear: { min: number; max: number },
  where: Record<string, ColumnCondition | undefined> | undefined
): number {
  let n = 1 + Math.max(0, fiscalYear.max - fiscalYear.min + 1)
  for (const c of Object.values(where ?? {})) if (c !== undefined) n += bindsOf(c)
  return n
}

export const globEscape = (text: string) => text.replace(/[*?[]/g, (m) => `[${m}]`)

const globWithin = (column: string, pattern: string) => {
  if (new TextEncoder().encode(pattern).length > MAX_GLOB_BYTES)
    throw invalid(`${column} の prefix・suffix・contains は escape 後に ${MAX_GLOB_BYTES} バイト以内にしてください（* ? [ は 3 バイトになります）`)
  return pattern
}

export const REQUIRED_COLUMNS = new Set(['document_kind', 'fiscal_year'])

export function buildWhere(
  t: FiscalTable,
  documentKind: string | undefined,
  fiscalYear: { min: number; max: number },
  where: Record<string, ColumnCondition | undefined> | undefined
): { sql: string; params: (string | number)[] } {
  const years = Array.from({ length: Math.min(MAX_YEARS, Math.max(0, fiscalYear.max - fiscalYear.min + 1)) }, (_, i) => fiscalYear.min + i)
  const parts = [`"fiscal_year" IN (${years.map(() => '?').join(', ')})`]
  const params: (string | number)[] = [...years]
  if (t.hasDocumentKind) {
    parts.push('"document_kind" = ?')
    params.push(documentKind!)
  }
  const bind = (column: string, op: string, value: string | number) => {
    parts.push(`"${column}" ${op} ?`)
    params.push(value)
  }
  const glob = (column: string, pattern: string) => bind(column, 'GLOB', globWithin(column, pattern))
  for (const [column, cond] of Object.entries(where ?? {})) {
    if (cond === undefined) continue
    const link = t.links?.find((l) => l.name === column)
    if (link) {
      const sub = (pred: string, negate: boolean) => parts.push(`"${link.key}" ${negate ? 'NOT IN' : 'IN'} (SELECT "${link.key}" FROM ${link.table}${pred ? ` WHERE ${pred}` : ''})`)
      if (cond.is_null !== undefined) sub('', cond.is_null as boolean)
      for (const [key, negate] of [['eq', false], ['not_eq', true]] as const) {
        const values = cond[key] as string[] | undefined
        if (values === undefined) continue
        sub(`"${column}" IN (${values.map(() => '?').join(', ')})`, negate)
        params.push(...values)
      }
      const patterns = [
        cond.prefix === undefined ? null : `${globEscape(cond.prefix as string)}*`,
        cond.suffix === undefined ? null : `*${globEscape(cond.suffix as string)}`,
        cond.contains === undefined ? null : `*${globEscape(cond.contains as string)}*`,
      ]
      for (const pattern of patterns) {
        if (pattern === null) continue
        sub(`"${column}" GLOB ?`, false)
        params.push(globWithin(column, pattern))
      }
      continue
    }
    const type = t.types.get(column)
    if (type === undefined || REQUIRED_COLUMNS.has(column)) throw invalid(`where に使えない列です: ${column}`)
    const list = (key: 'eq' | 'not_eq', negate: boolean) => {
      const values = cond[key] as (string | number)[] | undefined
      if (values === undefined) return
      parts.push(`"${column}" ${negate ? 'NOT IN' : 'IN'} (${values.map(() => '?').join(', ')})`)
      params.push(...values)
    }
    if (type === 'boolean') {
      bind(column, '=', cond.eq ? 1 : 0)
      continue
    }
    if (cond.is_null !== undefined) parts.push(`"${column}" IS ${cond.is_null ? '' : 'NOT '}NULL`)
    if (type === 'string' || type === 'integer') {
      list('eq', false)
      list('not_eq', true)
    }
    if (type === 'string') {
      if (cond.prefix !== undefined) glob(column, `${globEscape(cond.prefix as string)}*`)
      if (cond.suffix !== undefined) glob(column, `*${globEscape(cond.suffix as string)}`)
      if (cond.contains !== undefined) glob(column, `*${globEscape(cond.contains as string)}*`)
    } else {
      if (cond.min !== undefined) bind(column, '>=', cond.min as number)
      if (cond.max !== undefined) bind(column, '<=', cond.max as number)
    }
  }
  return { sql: parts.join(' AND '), params }
}

export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (typeof value === 'object' && value !== null)
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)
      .join(',')}}`
  return JSON.stringify(value) ?? 'null'
}

export interface OriginSource {
  table: string
  columns: readonly string[]
}

export interface Condition {
  sql: string
  params: (string | number)[]
}

export const withExtra = (where: Condition, extra: Condition | undefined): Condition =>
  extra ? { sql: `${where.sql} AND ${extra.sql}`, params: [...where.params, ...extra.params] } : where

async function pageOf(t: FiscalTable, input: SearchQuery, extra?: Condition) {
  const where = withExtra(buildWhere(t, input.document_kind, input.fiscal_year, input.where as never), extra)
  const keys = [...(input.order_by ?? [])]
  if (!keys.some((k) => k.column === t.primaryKey)) keys.push({ column: t.primaryKey })
  const order = keys.map((k) => `"${k.column}"${k.desc ? ' DESC' : ''}`).join(', ')
  const { page_size: limit, page_token: token, ...query } = input
  const fp = [`search_${t.kind}`, canonicalJson(query)]
  const offset = await decodeToken(token, fp)
  return {
    order,
    sql: `SELECT "${t.primaryKey}" FROM ${t.table} WHERE ${where.sql} ORDER BY ${order} LIMIT ? OFFSET ?`,
    params: [...where.params, limit + 1, offset],
    cut: async <T>(found: T[]) => ({ rows: found.slice(0, limit), next_page_token: found.length > limit ? await nextToken(offset + limit, fp) : null }),
  }
}

export const isLargestFirst = (input: SearchQuery, column: string) =>
  Object.values(input.where ?? {}).every((c) => c === undefined) && input.order_by?.length === 1 && input.order_by[0]!.column === column && input.order_by[0]!.desc === true

export async function searchKeys(t: FiscalTable, ctx: Ctx, input: SearchQuery, extra?: Condition) {
  const page = await pageOf(t, input, extra)
  const { results } = await ctx.db.prepare(page.sql).bind(...page.params).all()
  const { rows, next_page_token } = await page.cut(results)
  return { keys: rows.map((r) => r[t.primaryKey] as string), next_page_token }
}

export async function searchPage(t: FiscalTable, origin: OriginSource, ctx: Ctx, input: SearchQuery, opts: { extra?: Condition; view?: FiscalTable; keys?: FiscalTable } = {}) {
  const view = opts.view ?? t
  const page = await pageOf(opts.keys ?? t, input, opts.extra)
  const { results } = await ctx.db
    .prepare(
      `SELECT ${view.selectList}, ${origin.columns.map((c) => `"origin_${c}"`).join(', ')} FROM ${view.table} ` +
        `LEFT JOIN (SELECT ${origin.columns.map((c) => `"${c}" AS "origin_${c}"`).join(', ')} FROM ${origin.table}) ON "origin_origin_id" = "origin_id" ` +
        `WHERE "${t.primaryKey}" IN (${page.sql}) ORDER BY ${page.order}`
    )
    .bind(...page.params)
    .all()
  const { rows, next_page_token } = await page.cut(results)
  const origins = new Map(rows.filter((r) => r.origin_origin_id !== null).map((r) => [r.origin_origin_id as string, Object.fromEntries(origin.columns.map((c) => [c, r[`origin_${c}`]]))]))
  return { rows, next_page_token, origins: [...origins.keys()].sort().map((id) => origins.get(id)!) }
}
