import { Database } from 'bun:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import { SYNCED_TABLES } from './shared/repository/columns'
import type { Db, Statement } from './shared/repository/db'

class SqliteStatement implements Statement {
  constructor(
    private readonly db: Database,
    readonly sql: string,
    private readonly params: unknown[] = []
  ) {}
  bind(...values: unknown[]) {
    return new SqliteStatement(this.db, this.sql, values)
  }
  async all<T>() {
    return { results: this.db.query(this.sql).all(...(this.params as never[])) as T[] }
  }
  async first<T>() {
    return (this.db.query(this.sql).get(...(this.params as never[])) as T | null) ?? null
  }
}

export function testDb(): { db: Db; sqlite: Database } {
  return migrated('../migrations/')
}

export function testAssemblyDb(): { db: Db; sqlite: Database } {
  return migrated('../migrations-assembly/')
}

function migrated(dir: string): { db: Db; sqlite: Database } {
  const sqlite = new Database(':memory:')
  const migrations = new URL(dir, import.meta.url)
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
  const db: Db = {
    prepare: (sql) => new SqliteStatement(sqlite, sql),
    async batch(statements) {
      return Promise.all(statements.map((s) => s.all())) as never
    },
  }
  return { db, sqlite }
}

function insertRow(sqlite: Database, table: string, defaults: Record<string, unknown>, row: Record<string, unknown>) {
  const names = new Set(SYNCED_TABLES[table]!.columns.map((c) => c.name))
  const required = Object.fromEntries(SYNCED_TABLES[table]!.columns.filter((c) => c.nullable === false).map((c) => [c.name, c.type === 'string' ? 'x' : 1]))
  const full = Object.fromEntries(Object.entries({ ...required, ...defaults, ...row }).filter(([k]) => names.has(k)))
  const keys = Object.keys(full)
  sqlite.query(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...(Object.values(full) as never[]))
}

const ROOT_KEYS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind'] as const

function rootOf(sqlite: Database, row: Record<string, unknown>): string {
  if (typeof row.expenditure_id === 'string' && sqlite.query('SELECT 1 FROM expenditure WHERE expenditure_id = ?').get(row.expenditure_id)) return row.expenditure_id
  const root = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', amendment_number: null, account_name: '一般会計', ...Object.fromEntries(ROOT_KEYS.filter((k) => k in row).map((k) => [k, row[k]])) }
  const full = { account_kind: root.account_name, ...root }
  const id = JSON.stringify([full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name])
  sqlite
    .query(`INSERT OR IGNORE INTO expenditure (expenditure_id, ${ROOT_KEYS.join(', ')}) VALUES (?, ${ROOT_KEYS.map(() => '?').join(', ')})`)
    .run(id, ...(ROOT_KEYS.map((k) => full[k as keyof typeof full] ?? null) as never[]))
  return id
}

function insertOwnLocation(sqlite: Database, rowId: unknown, originId: unknown) {
  if (originId !== undefined && originId !== null) insertLocation(sqlite, { line_id: rowId as string, origin_id: originId as string })
}

export function insertSubject(sqlite: Database, row: Record<string, string | number | null>) {
  const id = row.subject_id ?? row.node_key ?? crypto.randomUUID()
  insertRow(sqlite, 'expenditure_subject', { subject_id: id, node_key: id, level: 'moku', code: '1' }, { ...row, expenditure_id: rootOf(sqlite, row) })
  insertOwnLocation(sqlite, id, row.origin_id)
}

export function insertDetail(sqlite: Database, row: Record<string, string | number | null>) {
  const id = row.detail_id ?? row.node_key ?? crypto.randomUUID()
  insertRow(sqlite, 'expenditure_detail', { detail_id: id, node_key: id, breakdown: 'project', source_heading: '備考', node_kind: '内訳1', depth: 1 }, { ...row, expenditure_id: rootOf(sqlite, row) })
  insertOwnLocation(sqlite, id, row.origin_id)
}

export function insertLocation(sqlite: Database, row: Record<string, string | number | null>) {
  insertRow(sqlite, 'expenditure_location', { kind: 'pdf' }, row)
}

export function insertOrigin(sqlite: Database, row: Record<string, string | number | null>) {
  const names = new Set(SYNCED_TABLES.fiscal_origin!.columns.map((c) => c.name))
  const full = Object.entries({ jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', format: 'pdf', ...row }).filter(([k]) => names.has(k))
  sqlite
    .query(`INSERT INTO fiscal_origin (${full.map(([k]) => k).join(',')}) VALUES (${full.map(() => '?').join(',')})`)
    .run(...(full.map(([, v]) => v) as never[]))
}

export function insertJurisdiction(sqlite: Database, row: { jurisdiction_code: string; name: string; prefecture_name?: string; official_url?: string }) {
  const prefecture_code = row.jurisdiction_code.slice(0, 2)
  sqlite
    .query('INSERT INTO jurisdiction (jurisdiction_code, name, prefecture_code, prefecture_name, ocd_id, official_url) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.jurisdiction_code, row.name, prefecture_code, row.prefecture_name ?? '東京都', `ocd-division/country:jp/prefecture:${prefecture_code}/city:${row.jurisdiction_code}`, row.official_url ?? null)
}

export function insertCoverage(
  sqlite: Database,
  row: { jurisdiction_code: string; fiscal_year: number; document_kind: string; account_name: string; account_kind?: string; origin_id: string; amounts?: Record<string, number> }
) {
  const { amounts = {}, ...full } = { account_kind: row.account_name, ...row }
  const id = JSON.stringify([full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name])
  const columns = ['expenditure_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', ...Object.keys(amounts)]
  sqlite
    .query(`INSERT OR IGNORE INTO expenditure (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(id, full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name, full.account_kind, ...Object.values(amounts))
  sqlite
    .query('INSERT INTO expenditure_origin_link (link_id, expenditure_id, origin_id) VALUES (?, ?, ?)')
    .run(JSON.stringify([id, full.origin_id]), id, full.origin_id)
}
