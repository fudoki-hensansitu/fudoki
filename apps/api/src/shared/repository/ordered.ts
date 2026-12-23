import type { FiscalTable } from './columns'
import { decodeKeyToken, nextKeyToken, type PageKey } from './paging'
import { buildWhere, canonicalJson, withExtra, type Condition, type SearchQuery } from './search'

type Walk = { minRows: number; rowsPerResult: number }
export const WALKS: Record<'id' | 'amount', Walk> = { id: { minRows: 5000, rowsPerResult: 25 }, amount: { minRows: 20000, rowsPerResult: 50 } }

export interface OrderedSearch {
  name: string
  parent: readonly string[]
  extra?: Condition
  all: FiscalTable
  byId: { rows: string; table: FiscalTable }
  byAmount: Record<string, { expenditure: string; table: FiscalTable; rows: string; lines?: string }>
  walks?: typeof WALKS | null
}

export type KeyRow = Record<string, unknown>
export interface Keys extends Condition {
  order: string
}

const quoted = (columns: readonly string[]) => columns.map((c) => `"${c}"`)
const directed = (terms: readonly string[], desc: boolean) => terms.map((c) => `${c}${desc ? ' DESC' : ''}`).join(', ')

const orderOf = (input: SearchQuery, s: OrderedSearch) => {
  const id = s.all.primaryKey
  const by = input.order_by?.[0]
  const desc = by?.desc === true
  if (!by || input.where?.[by.column]?.is_null === true) return { id, columns: [id], desc }
  return { id, amount: by.column, columns: [by.column, s.byAmount[by.column]!.expenditure, id], desc }
}
type Order = ReturnType<typeof orderOf>

const orderSql = ({ amount, columns, desc }: Order) => {
  if (!amount) return directed(quoted(columns), desc)
  const [yen, expenditure, id] = quoted(columns)
  return `${yen} IS NULL, ${directed([yen!, `CASE WHEN ${yen} IS NOT NULL THEN ${expenditure} END`, id!], desc)}`
}

const after = ({ id, amount, columns, desc }: Order, key: PageKey | undefined): Condition | undefined => {
  if (!key) return undefined
  const op = desc ? '<' : '>'
  const params = key as (string | number)[]
  if (!amount) return { sql: `"${id}" ${op} ?`, params }
  if (key[0] === null) return { sql: `"${amount}" IS NULL AND "${id}" ${op} ?`, params: params.slice(2) }
  return { sql: `((${quoted(columns).join(', ')}) ${op} (?, ?, ?) OR "${amount}" IS NULL)`, params }
}

function walkOf(input: SearchQuery, s: OrderedSearch, order: Order, key: PageKey | undefined, walks: typeof WALKS) {
  const { amount, desc } = order
  const rowsOf = ({ minRows, rowsPerResult }: Walk) => Math.max(minRows, rowsPerResult * (input.page_size + 1))
  const [from, to] = desc ? ['<=', '>='] : ['>=', '<=']
  const last = desc ? `''` : `'~'`
  if (!amount || key?.[0] === null) {
    const id = `"${order.id}"`
    const start: Condition = key ? { sql: `${id} ${from} ?`, params: [key.at(-1) as string] } : { sql: '1 = 1', params: [] }
    return {
      table: s.byId.table,
      order: directed([id], desc),
      within: { sql: `${id} ${to} COALESCE((SELECT ${id} FROM ${s.byId.rows} WHERE ${start.sql} ORDER BY ${directed([id], desc)} LIMIT 1 OFFSET ${rowsOf(walks.id)}), ${last})`, params: start.params },
    }
  }
  const { table, rows, lines = '1 = 1' } = s.byAmount[amount]!
  const bound = input.where?.[amount]?.[desc ? 'max' : 'min'] as number | undefined
  const startAt = (yen: string, expenditure: string): Condition =>
    key ? { sql: `(${yen}, ${expenditure}) ${from} (?, ?)`, params: key.slice(0, 2) as (string | number)[] }
    : bound === undefined ? { sql: `${yen} IS NOT NULL`, params: [] }
    : { sql: `${yen} ${from} ?`, params: [bound] }
  const line = startAt('"amount_yen"', '"expenditure_id"')
  const endOf = (column: string) => `(SELECT ${column} FROM ${rows} WHERE ${line.sql} AND "amount_yen" IS NOT NULL AND ${lines} ORDER BY ${directed(['"amount_yen"', '"expenditure_id"'], desc)} LIMIT 1 OFFSET ${rowsOf(walks.amount)})`
  const [yen, expenditure] = quoted(order.columns)
  const start = startAt(yen!, expenditure!)
  return {
    table,
    order: directed(quoted(order.columns), desc),
    within: {
      sql: `${start.sql} AND (${yen}, ${expenditure}) ${to} (COALESCE(${endOf('"amount_yen"')}, ${desc ? Number.MIN_SAFE_INTEGER : Number.MAX_SAFE_INTEGER}), COALESCE(${endOf('"expenditure_id"')}, ${last}))`,
      params: [...start.params, ...line.params, ...line.params],
    },
  }
}

export async function searchOrdered<R extends KeyRow>(input: SearchQuery, s: OrderedSearch, read: (keys: Keys) => Promise<R[]>) {
  const { page_size: limit, page_token, ...query } = input
  const fp = [s.name, ...s.parent, canonicalJson(query)]
  const order = orderOf(input, s)
  const { offset, key } = await decodeKeyToken(page_token, fp, order.columns.length)
  const base = [s.extra, after(order, key)].reduce(withExtra, buildWhere(s.all, input.document_kind, input.fiscal_year, input.where))
  const find = (t: FiscalTable, sorted: string, where: Condition) =>
    read({ sql: `SELECT ${quoted(order.columns).join(', ')} FROM ${t.table} WHERE ${where.sql} ORDER BY ${sorted} LIMIT ?`, params: [...where.params, limit + 1], order: orderSql(order) })

  const walk = s.walks ? walkOf(input, s, order, key, s.walks) : undefined
  const walked = walk ? await find(walk.table, walk.order, withExtra(base, walk.within)) : []
  const rows = walked.length > limit ? walked : await find(s.all, orderSql(order), base)
  const last = rows.length > limit ? rows[limit - 1] : undefined
  return {
    rows: rows.slice(0, limit),
    next_page_token: last ? await nextKeyToken(offset + limit, order.columns.map((c) => (last[c] ?? null) as string | number | null), fp) : null,
  }
}
