import { Database } from 'bun:sqlite'
import { createApp } from './app'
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

export const uuidOf = (hex: string) => [8, 4, 4, 4, 12].reduce<[string[], number]>(([out, at], n) => [[...out, hex.slice(at, at + n).padEnd(n, '0')], at + n], [[], 0])[0].join('-')
export const charId = (c: string) => uuidOf(c.repeat(32))
export const testId = (...parts: unknown[]) => uuidOf(new Bun.CryptoHasher('sha256').update(JSON.stringify(parts)).digest('hex'))

const ROOT_KEYS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind'] as const

function rootOf(sqlite: Database, row: Record<string, unknown>): string {
  if (typeof row.expenditure_id === 'string' && sqlite.query('SELECT 1 FROM expenditure WHERE expenditure_id = ?').get(row.expenditure_id)) return row.expenditure_id
  const root = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', amendment_number: null, account_name: '一般会計', ...Object.fromEntries(ROOT_KEYS.filter((k) => k in row).map((k) => [k, row[k]])) }
  const full = { account_kind: root.account_name, ...root }
  const id = testId(full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name)
  sqlite
    .query(`INSERT OR IGNORE INTO expenditure (expenditure_id, ${ROOT_KEYS.join(', ')}, total_yen) VALUES (?, ${ROOT_KEYS.map(() => '?').join(', ')}, 0)`)
    .run(id, ...(ROOT_KEYS.map((k) => full[k as keyof typeof full] ?? null) as never[]))
  return id
}

function insertOwnLocation(sqlite: Database, rowId: unknown, originId: unknown) {
  if (!sqlite.query('SELECT 1 FROM expenditure_location WHERE line_id = ?').get(rowId as string)) insertLocation(sqlite, { line_id: rowId as string, origin_id: (originId as string | null | undefined) ?? 'x' })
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
  sqlite.query('DELETE FROM expenditure_location WHERE line_id = ?').run(row.line_id as string)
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
  const { amounts: given = {}, ...full } = { account_kind: row.account_name, ...row }
  const amounts = { total_yen: 0, ...given }
  const id = testId(full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name)
  const columns = ['expenditure_id', 'jurisdiction_code', 'fiscal_year', 'document_kind', 'account_name', 'account_kind', ...Object.keys(amounts)]
  sqlite
    .query(`INSERT OR IGNORE INTO expenditure (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .run(id, full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name, full.account_kind, ...Object.values(amounts))
  sqlite
    .query('INSERT INTO expenditure_origin_link (link_id, expenditure_id, origin_id) VALUES (?, ?, ?)')
    .run(JSON.stringify([id, full.origin_id]), id, full.origin_id)
}

export const TEST_API_KEY = 'sk_test_valid'
export const TEST_USER_ID = 'user_test'
export const TEST_SECRET = 'internal-secret'

export function memoryCache() {
  const store = new Map<string, string>()
  return {
    store,
    match: async (req: Request) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req: Request, res: Response) => void store.set(req.url, await res.text()),
  }
}

type StubKey = { user_id: string; organization_id: string; permissions: string[] }

export function platformStub(keys: Record<string, StubKey> = {}) {
  const calls: string[] = []
  const all: Record<string, StubKey> = { [TEST_API_KEY]: { user_id: TEST_USER_ID, organization_id: 'org_test', permissions: ['fudoki:read'] }, ...keys }
  const fetch = async (req: Request) => {
    if (req.headers.get('x-internal-secret') !== TEST_SECRET) return new Response('', { status: 404 })
    const { key } = (await req.json()) as { key: string }
    calls.push(key)
    const found = all[key]
    return found ? Response.json(found) : Response.json({ error: 'invalid_key' }, { status: 401 })
  }
  return { fetch, calls }
}

export function limiter(limit = Infinity) {
  const counts = new Map<string, number>()
  return {
    counts,
    limit: async ({ key }: { key: string }) => {
      const n = (counts.get(key) ?? 0) + 1
      counts.set(key, n)
      return { success: n <= limit }
    },
  }
}

export const authEnv = (platform = platformStub()) => ({
  PLATFORM: platform,
  PLATFORM_INTERNAL_SECRET: TEST_SECRET,
  API_KEY_FAILURES: limiter(),
  API_CALLER_LIMIT: limiter(),
})

export function authedApp() {
  const cache = memoryCache()
  const app = createApp({ cache: () => cache })
  const withKey = (init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (!headers.has('authorization')) headers.set('authorization', `Bearer ${TEST_API_KEY}`)
    return { ...init, headers }
  }
  return {
    request: (path: string, init?: RequestInit, env: object = {}, executionCtx?: object) => app.request(path, withKey(init), { ...authEnv(), ...env }, executionCtx as never),
    fetch: (req: Request, env: object = {}) => app.fetch(new Request(req, withKey({ headers: req.headers })), { ...authEnv(), ...env }),
  }
}
