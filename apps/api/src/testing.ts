import { Database } from 'bun:sqlite'
import { readdirSync, readFileSync } from 'node:fs'
import columnsJson from './columns.json'
import type { Db, Statement } from './shared/repository/db'
import { createApp } from './app'

// テスト用: bun:sqlite を D1 の prepare / bind / all / first / batch に被せる。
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

interface TableJson {
  primary_key: string
  indexes: string[][]
  columns: { name: string; type: string; nullable?: boolean }[]
}
const TABLES = (columnsJson as unknown as { tables: Record<string, TableJson> }).tables

/** columns.json の主キーと index で表を作る（D1 と同じ形）。 */
function createTables(sqlite: Database) {
  for (const [table, t] of Object.entries(TABLES)) {
    const cols = t.columns.map((c) => `"${c.name}" ${c.type === 'string' ? 'text' : c.type === 'number' ? 'real' : 'integer'}`)
    sqlite.exec(`CREATE TABLE ${table} (${cols.join(', ')}, PRIMARY KEY (${t.primary_key}))`)
    for (const index of t.indexes) sqlite.exec(`CREATE INDEX ${table}_${index.join('_')} ON ${table} (${index.join(', ')})`)
  }
}

export function testDb(): { db: Db; sqlite: Database } {
  const sqlite = new Database(':memory:')
  const migrations = new URL('../migrations/', import.meta.url)
  for (const file of readdirSync(migrations).filter((f) => f.endsWith('.sql')).sort()) sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'))
  createTables(sqlite)
  const db: Db = {
    prepare: (sql) => new SqliteStatement(sqlite, sql),
    async batch(statements) {
      return Promise.all(statements.map((s) => s.all())) as never
    },
  }
  return { db, sqlite }
}

function insertRow(sqlite: Database, table: string, defaults: Record<string, unknown>, row: Record<string, unknown>) {
  // 非 NULL の列は、指定が無ければ型ごとの既定値で埋める（MCP の outputSchema の検査に通る行にする）。表に無い列は捨てる
  const names = new Set(TABLES[table]!.columns.map((c) => c.name))
  const required = Object.fromEntries(TABLES[table]!.columns.filter((c) => c.nullable === false).map((c) => [c.name, c.type === 'string' ? 'x' : 1]))
  const full = Object.fromEntries(Object.entries({ ...required, ...defaults, ...row }).filter(([k]) => names.has(k)))
  const keys = Object.keys(full)
  sqlite.query(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).run(...(Object.values(full) as never[]))
}

const ROOT_KEYS = ['jurisdiction_code', 'fiscal_year', 'document_kind', 'amendment_number', 'account_name', 'account_kind'] as const

/**
 * 科目・内訳の行の根（自治体・年度・資料区分・会計）を歳出の根の表に置き、その ID を返す。
 * 科目・内訳の表は根の値を持たないので（ADR 0047）、行に書いた根の値はここで根の表へ移す。
 */
function rootOf(sqlite: Database, row: Record<string, unknown>): string {
  // 根の表にある ID を指定したときだけそれを使う（非 NULL の列を既定値で埋めた行の 'x' は使わない）
  if (typeof row.expenditure_id === 'string' && sqlite.query('SELECT 1 FROM expenditure WHERE expenditure_id = ?').get(row.expenditure_id)) return row.expenditure_id
  const root = { jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', amendment_number: null, account_name: '一般会計', ...Object.fromEntries(ROOT_KEYS.filter((k) => k in row).map((k) => [k, row[k]])) }
  const full = { account_kind: root.account_name, ...root }
  // insertCoverage と同じ ID（補正号は試験では使わない）
  const id = JSON.stringify([full.jurisdiction_code, full.fiscal_year, full.document_kind, full.account_name])
  sqlite
    .query(`INSERT OR IGNORE INTO expenditure (expenditure_id, ${ROOT_KEYS.join(', ')}) VALUES (?, ${ROOT_KEYS.map(() => '?').join(', ')})`)
    .run(id, ...(ROOT_KEYS.map((k) => full[k as keyof typeof full] ?? null) as never[]))
  return id
}

/** marts と同じく、科目・内訳の1行ごとに印字の位置の行を置く（出典はここから引く）。 */
function insertOwnLocation(sqlite: Database, rowId: unknown, originId: unknown) {
  if (originId !== undefined && originId !== null) insertLocation(sqlite, { line_id: rowId as string, origin_id: originId as string })
}

/** 科目の表の1行。subject_id を省くと node_key と同じにする。origin_id があれば印字の位置の行も置く。根の値は根の表へ置く */
export function insertSubject(sqlite: Database, row: Record<string, string | number | null>) {
  const id = row.subject_id ?? row.node_key ?? crypto.randomUUID()
  insertRow(sqlite, 'expenditure_subject', { subject_id: id, node_key: id, level: '目', code: '1' }, { ...row, expenditure_id: rootOf(sqlite, row) })
  insertOwnLocation(sqlite, id, row.origin_id)
}

/** 内訳の表の1行。origin_id があれば印字の位置の行も置く。根の値は根の表へ置く */
export function insertDetail(sqlite: Database, row: Record<string, string | number | null>) {
  const id = row.detail_id ?? row.node_key ?? crypto.randomUUID()
  insertRow(sqlite, 'expenditure_detail', { detail_id: id, node_key: id, breakdown: '事業', source_heading: '備考', node_kind: '内訳1', depth: 1 }, { ...row, expenditure_id: rootOf(sqlite, row) })
  insertOwnLocation(sqlite, id, row.origin_id)
}

/** 印字の位置の1行。 */
export function insertLocation(sqlite: Database, row: Record<string, string | number | null>) {
  insertRow(sqlite, 'expenditure_location', { kind: 'pdf' }, row)
}

/** origin の列は columns.json にあるものだけ入れる。 */
export function insertOrigin(sqlite: Database, row: Record<string, string | number | null>) {
  const names = new Set(TABLES.fiscal_origin!.columns.map((c) => c.name))
  const full = Object.entries({ jurisdiction_code: '132039', fiscal_year: 2024, document_kind: 'settlement', format: 'pdf', ...row }).filter(([k]) => names.has(k))
  sqlite
    .query(`INSERT INTO fiscal_origin (${full.map(([k]) => k).join(',')}) VALUES (${full.map(() => '?').join(',')})`)
    .run(...(full.map(([, v]) => v) as never[]))
}

/** 自治体マスタの1行。 */
export function insertJurisdiction(sqlite: Database, row: { jurisdiction_code: string; name: string; prefecture_name?: string; official_url?: string }) {
  const prefecture_code = row.jurisdiction_code.slice(0, 2)
  sqlite
    .query('INSERT INTO jurisdiction (jurisdiction_code, name, prefecture_code, prefecture_name, ocd_id, official_url) VALUES (?, ?, ?, ?, ?, ?)')
    .run(row.jurisdiction_code, row.name, prefecture_code, row.prefecture_name ?? '東京都', `ocd-division/country:jp/prefecture:${prefecture_code}/city:${row.jurisdiction_code}`, row.official_url ?? null)
}

/** 歳出の根の1行と、出典との組。ID は行の中身から作る（一意であればよい）。 */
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

/** 試験で WorkOS が有効と答えるキー */
export const TEST_API_KEY = 'sk_test_valid'
export const TEST_USER_ID = 'user_test'
export const TEST_ORG_ID = 'org_developers'

/** Workers の Cache API の代わり。max-age は見ない */
export function memoryCache() {
  const store = new Map<string, string>()
  return {
    store,
    match: async (req: Request) => (store.has(req.url) ? new Response(store.get(req.url)) : undefined),
    put: async (req: Request, res: Response) => void store.set(req.url, await res.text()),
  }
}

/** WorkOS の検証 API の代わり。keys にあるキーをその内容で答え、他は api_key: null */
type StubKey = { owner: { type: string; id: string; organization_id?: string }; permissions: string[] }
export function workosStub(keys: Record<string, StubKey> = {}) {
  const calls: string[] = []
  const all: Record<string, StubKey> = { [TEST_API_KEY]: { owner: { type: 'user', id: TEST_USER_ID, organization_id: TEST_ORG_ID }, permissions: ['fudoki:read'] }, ...keys }
  const fetch = async (_url: string, init: RequestInit) => {
    const { value } = JSON.parse(init.body as string) as { value: string }
    calls.push(value)
    return Response.json({ api_key: all[value] ?? null })
  }
  return { fetch, calls }
}

/** API キーの検査に要る binding。limiter は常に通す */
export function authEnv(overrides: Record<string, unknown> = {}) {
  const points: unknown[] = []
  return {
    WORKOS_API_KEY: 'sk_server',
    WORKOS_DEVELOPERS_ORG_ID: TEST_ORG_ID,
    API_KEY_FAILURES: { limit: async () => ({ success: true }) },
    API_CALLER_LIMIT: { limit: async () => ({ success: true }) },
    API_CALLS: { writeDataPoint: (p: unknown) => void points.push(p) },
    points,
    ...overrides,
  }
}

/**
 * 有効な API キーを付けて呼ぶ app。REST の中身を確かめる試験が使う（認証そのものは auth.test.ts）。
 * 要求に Authorization が無ければ TEST_API_KEY を付け、env に API キーの検査の binding を足す。
 */
export function authedApp() {
  const cache = memoryCache()
  const app = createApp({ fetch: workosStub().fetch, cache: () => cache })
  const withKey = (init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (!headers.has('authorization')) headers.set('authorization', `Bearer ${TEST_API_KEY}`)
    return { ...init, headers }
  }
  return {
    request: (path: string, init?: RequestInit, env: Record<string, unknown> = {}) => app.request(path, withKey(init), { ...authEnv(), ...env }),
    fetch: (req: Request, env: Record<string, unknown> = {}) => app.fetch(new Request(req, withKey({ headers: req.headers })), { ...authEnv(), ...env }),
  }
}
