import { z } from 'zod'
import { AMOUNT_PHASES } from '../../../../../packages/fiscal/codes'
import jurisdictionYml from '../../../../../pipeline/dbt/models/marts/jurisdiction/_models.yml'
import fiscalYml from '../../../../../pipeline/dbt/models/marts/fiscal/_models.yml'
import expenditureYml from '../../../../../pipeline/dbt/models/marts/expenditure/_models.yml'
import revenueYml from '../../../../../pipeline/dbt/models/marts/revenue/_models.yml'
import evaluationYml from '../../../../../pipeline/dbt/models/marts/evaluation/_models.yml'
import projectYml from '../../../../../pipeline/dbt/models/marts/project/_models.yml'
import sourceYml from '../../../../../pipeline/dbt/models/marts/source/_models.yml'
import seedsYml from '../../../../../pipeline/dbt/seeds/fiscal/_seeds.yml'
import d1SourcesYml from '../../../../../pipeline/dbt/models/d1/_sources.yml'

export type ColumnType = 'string' | 'integer' | 'number' | 'boolean'

export interface ColumnSpec {
  name: string
  type: ColumnType
  description: string | null
  nullable?: boolean
  values?: (string | number)[]
}

export interface TableSpec {
  primary_key: string
  columns: ColumnSpec[]
}

interface YmlColumn {
  name: string
  data_type?: string
  description?: string
  data_tests?: (string | Record<string, { values?: (string | number)[]; arguments?: { values: (string | number)[] } }>)[]
}
interface YmlNode {
  name: string
  config?: { meta?: { d1?: { primary_key: string | string[]; private?: string } } }
  columns?: YmlColumn[]
}
interface Yml {
  models?: YmlNode[]
  seeds?: YmlNode[]
  sources?: { tables: YmlNode[] }[]
}

export const YMLS = { jurisdictionYml, fiscalYml, expenditureYml, revenueYml, evaluationYml, projectYml, sourceYml, seedsYml, d1SourcesYml } as Record<string, Yml>

const DATA_TYPES: Record<string, ColumnType> = { varchar: 'string', bigint: 'integer', double: 'number', boolean: 'boolean' }

function columnSpec(table: string, c: YmlColumn): ColumnSpec {
  const type = DATA_TYPES[c.data_type ?? '']
  if (!type) throw new Error(`${table}.${c.name}: data_type が ${c.data_type}（${Object.keys(DATA_TYPES).join(', ')} のどれかにする）`)
  const tests = c.data_tests ?? []
  const accepted = tests.find((t) => typeof t === 'object' && 'accepted_values' in t) as Record<string, { values?: (string | number)[]; arguments?: { values: (string | number)[] } }> | undefined
  const values = accepted && (accepted.accepted_values!.arguments ?? accepted.accepted_values!).values
  return { name: c.name, type, nullable: !tests.includes('not_null'), description: c.description ?? null, ...(values ? { values } : {}) }
}

const d1Nodes = (kind: 'synced' | 'direct') =>
  Object.values(YMLS).flatMap((doc) => (kind === 'synced' ? [...(doc.models ?? []), ...(doc.seeds ?? [])] : (doc.sources ?? []).flatMap((s) => s.tables))).filter((n) => n.config?.meta?.d1)

const specOf = (n: YmlNode) => ({ primary_key: n.config!.meta!.d1!.primary_key, columns: (n.columns ?? []).map((c) => columnSpec(n.name, c)) })

export const SYNCED_TABLES: Record<string, TableSpec> = Object.fromEntries(d1Nodes('synced').map((n) => [n.name, specOf(n) as TableSpec]))

export const DIRECT_TABLES: Record<string, { primary_key: string | string[]; columns: ColumnSpec[] }> = Object.fromEntries(d1Nodes('direct').map((n) => [n.name, specOf(n)]))

export const PRIVATE_TABLES: Record<string, string> = Object.fromEntries(
  [...d1Nodes('synced'), ...d1Nodes('direct')].flatMap((n) => (n.config!.meta!.d1!.private ? [[n.name, n.config!.meta!.d1!.private]] : []))
)

export const selectList = (columns: ColumnSpec[]) => columns.map((c) => `"${c.name}"`).join(', ')

export const DOCUMENT_KINDS = ['settlement', 'initial'] as const

export interface FiscalTable {
  kind: 'subjects' | 'details' | 'revenue_subjects' | 'revenue_details' | 'evaluation_sheets' | 'project_years'
  table: string
  primaryKey: string
  hasDocumentKind: boolean
  columns: ColumnSpec[]
  types: ReadonlyMap<string, ColumnType>
  selectList: string
}

export const fiscalTable = (kind: FiscalTable['kind'], table: string): FiscalTable => {
  const t = SYNCED_TABLES[table]!
  return {
    kind,
    table,
    primaryKey: t.primary_key,
    hasDocumentKind: t.columns.some((c) => c.name === 'document_kind'),
    columns: t.columns,
    types: new Map(t.columns.map((c) => [c.name, c.type])),
    selectList: selectList(t.columns),
  }
}

export const ROOT_COLUMNS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind'] as const

const DERIVED_COLUMNS: Record<string, ColumnSpec> = Object.fromEntries(
  (
    [
      ['amount_phase', 'string', '金額の段階。proposed 予算案・approved 当初予算・adjusted 補正後の予算・adjusted_before_transfer 補正後の予算（流用・充用前）・executed 決算・執行実績。今は document_kind と1対1で、settlement は executed、initial は approved。', false, AMOUNT_PHASES],
      ['kan_code', 'string', '所属する出典の款番号（款では自分）。科目の親を辿って求める。', false],
      ['kan_name', 'string', '所属する款の出典の名称（款では自分）。款の番号は自治体ごとに違うので、比較の絞り込みはこの列で行う。', false],
      ['kou_code', 'string', '所属する出典の項番号（項では自分）。款と、款の直下の目では NULL。', true],
      ['kou_name', 'string', '所属する項の出典の名称（項では自分）。款と、款の直下の目では NULL。', true],
      ['moku_code', 'string', '所属する出典の目番号（目では自分）。款・項では NULL。', true],
      ['moku_name', 'string', '所属する目の名称（目では自分）。款・項（内訳では項の直下の内訳）では NULL。', true],
      ['source_page', 'integer', '名前が印字された出典の頁（origin_id の PDF の中で1から数える）。URL に #page=<頁> を付けるとその頁が開く。CSV の出典と、位置の分からない行では NULL。', true],
    ] as const
  ).map(([name, type, description, nullable, values]) => [name, { name, type, description, nullable, ...(values ? { values: [...values] } : {}) }])
)
export const DETAIL_LEAF: ColumnSpec = { name: 'is_leaf', type: 'boolean', nullable: false, description: '内訳の子を持たないか。' }

export const pathExprs = (subject: string, parent = 'p', grandparent = 'g') => ({
  kan_code: `CASE WHEN ${subject}."level" = 'kan' THEN ${subject}."code" WHEN ${parent}."level" = 'kan' THEN ${parent}."code" ELSE ${grandparent}."code" END`,
  kan_name: `CASE WHEN ${subject}."level" = 'kan' THEN ${subject}."name" WHEN ${parent}."level" = 'kan' THEN ${parent}."name" ELSE ${grandparent}."name" END`,
  kou_code: `CASE WHEN ${subject}."level" = 'kou' THEN ${subject}."code" WHEN ${parent}."level" = 'kou' THEN ${parent}."code" END`,
  kou_name: `CASE WHEN ${subject}."level" = 'kou' THEN ${subject}."name" WHEN ${parent}."level" = 'kou' THEN ${parent}."name" END`,
  moku_code: `CASE WHEN ${subject}."level" = 'moku' THEN ${subject}."code" END`,
  moku_name: `CASE WHEN ${subject}."level" = 'moku' THEN ${subject}."name" END`,
})

export function searchView(kind: FiscalTable['kind'], table: string, order: readonly string[], exprs: Record<string, string>, from: string, extra: Record<string, ColumnSpec>, rootTable: string): FiscalTable {
  const own = SYNCED_TABLES[table]!
  const root = SYNCED_TABLES[rootTable]!.columns
  const specOf = (name: string): ColumnSpec =>
    extra[name] ?? DERIVED_COLUMNS[name] ?? own.columns.find((c) => c.name === name) ?? root.find((c) => c.name === name) ?? (() => { throw new Error(`${table}.${name} の列の定義が無い`) })()
  const columns = order.map(specOf)
  const exprOf = (name: string) =>
    exprs[name] ?? ((ROOT_COLUMNS as readonly string[]).includes(name) ? `e."${name}"` : own.columns.some((c) => c.name === name) ? `x."${name}"` : (() => { throw new Error(`${table}.${name} の式が無い`) })())
  return {
    kind,
    table: `(SELECT ${order.map((n) => `${exprOf(n)} AS "${n}"`).join(', ')} FROM ${from})`,
    primaryKey: own.primary_key,
    hasDocumentKind: true,
    columns,
    types: new Map(columns.map((c) => [c.name, c.type])),
    selectList: selectList(columns),
  }
}

export const AMOUNT_PHASE = `CASE e."document_kind" WHEN 'settlement' THEN 'executed' ELSE 'approved' END`

export const ORIGIN_TABLE = 'fiscal_origin'
export const ORIGIN_SELECT_LIST = selectList(SYNCED_TABLES[ORIGIN_TABLE]!.columns)

export type Row = Record<string, string | number | boolean | null>

export function toRow(columns: ColumnSpec[], raw: Record<string, unknown>): Row {
  const row: Row = {}
  for (const c of columns) {
    const v = raw[c.name] ?? null
    row[c.name] = c.type === 'boolean' && v !== null ? v === 1 || v === true : (v as string | number | null)
  }
  return row
}

export const zodOf = (type: ColumnType) =>
  type === 'string' ? z.string() : type === 'boolean' ? z.boolean() : z.number()

export const nullableIf = (schema: z.ZodType, c: ColumnSpec) => (c.nullable === false ? schema : schema.nullable())

export const selectListOf = (table: string) => selectList(SYNCED_TABLES[table]!.columns)
export const columnsOf = (table: string) => (SYNCED_TABLES[table] ?? DIRECT_TABLES[table])!.columns
export const primaryKeyOf = (table: string) => SYNCED_TABLES[table]!.primary_key

const cofogCode = (kind: 'initial' | 'settlement'): ColumnSpec => ({
  name: `${kind}_cofog_code`,
  type: 'string',
  nullable: true,
  description: `${kind === 'initial' ? '当初予算' : '決算'}の科目（${kind}_expenditure_subject_id）の cofog_code（例 '10.4'）。科目から引く。分類の無い科目は NULL。絞り込みだけに使い、行には返さない。`,
})
export const COFOG_CODE_COLUMNS = [cofogCode('initial'), cofogCode('settlement')]

export const viewOf = (kind: FiscalTable['kind'], table: string, primaryKey: string, columns: ColumnSpec[]): FiscalTable => ({
  kind,
  table,
  primaryKey,
  hasDocumentKind: false,
  columns,
  types: new Map(columns.map((c) => [c.name, c.type])),
  selectList: selectList(columns),
})

export function described<T extends z.ZodRawShape>(table: string | readonly ColumnSpec[], shape: T): T {
  const columns = typeof table === 'string' ? (SYNCED_TABLES[table] ?? DIRECT_TABLES[table])!.columns : table
  return Object.fromEntries(
    Object.entries(shape).map(([name, schema]) => [name, (schema as z.ZodType).describe(columns.find((c) => c.name === name)?.description ?? '')])
  ) as unknown as T
}
