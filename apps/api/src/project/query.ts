// 事業の集約の read model。事業・事業の年度の表は外部キーだけを持ち、名前・会計・款項目・科目・金額は
// 歳出の集約の内訳（expenditure_detail）とその科目・根から JOIN で引く。集約をまたいで読むのはこのファイルだけ
// （docs/adr/0055-api-layers-per-aggregate.md）。事業・年度・直下の事業は1つの batch（トランザクション）で読む。
// 評価シートは別の集約なので返さない（事業の ID で評価シートの検索から引く）。
import { z } from 'zod'
import { ApiError, MAX_BINDS } from '../shared/domain'
import { COFOG_CODE_COLUMNS, columnsOf, described, pathExprs, primaryKeyOf, selectList, toRow, viewOf, type ColumnSpec, type ColumnType, type FiscalTable } from '../shared/repository/columns'
import type { Ctx } from '../shared/repository/db'
import { searchRows, type SearchQuery } from '../shared/repository/search'
import { MAX_CHILDREN } from './domain'
import { PROJECT_TABLE, PROJECT_YEAR_BASE } from './repository'

// 事業・事業の年度の表は外部キーだけを持ち、名前・会計・款項目・科目・金額は指した内訳（expenditure_detail）から、
// 自治体は事業から JOIN で引く（表どうしで値を写さない）。API の行は JOIN した後の形で、引いた列の説明はここに書く。
const joined = (name: string, type: ColumnType, description: string, nullable = true): ColumnSpec => ({ name, type, description, nullable })

/** 事業の年度の行に JOIN で足す列 */
const PROJECT_YEAR_JOINED: ColumnSpec[] = [
  joined('jurisdiction_code', 'string', '全国地方公共団体コード（6桁）。事業（project）から引く。', false),
  joined('name', 'string', 'この年度の事業の名前（当初予算の表記を優先）。指した内訳の名前。', false),
  joined('account_name', 'string', '会計の名前。指した内訳の会計。', false),
  joined('kan_name', 'string', '款の名前。'),
  joined('kou_name', 'string', '項の名前。'),
  joined('moku_name', 'string', '目の名前。目の無い項の下の事業は NULL。'),
  joined('initial_expenditure_subject_id', 'string', '当初予算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。当初予算に無い年度は NULL。科目の分野（COFOG）はこの ID で科目から引く。'),
  joined('settlement_expenditure_subject_id', 'string', '決算書の事業の行が載る科目（目。目の無い項の下は項）。expenditure_subject の subject_id。決算に無い年度は NULL。'),
  joined('budget_yen', 'integer', '当初予算額（円）。当初予算書の事業の行の金額。'),
  joined('settled_yen', 'integer', '支出済額（円）。決算書の事業の行の金額。'),
]

/** 事業の行に JOIN で足す列（最新の年度の行から引く） */
const PROJECT_JOINED: ColumnSpec[] = [
  joined('name', 'string', '最新の年度の事業の名前（当初予算の表記を優先。所管課の【】・[] を含む出典の表記のまま）。', false),
  joined('account_name', 'string', '最新の年度の会計の名前。', false),
]

const columnOf = (table: string, name: string) => columnsOf(table).find((c) => c.name === name)!
const ordered = (table: string, joinedCols: ColumnSpec[], order: string[]) =>
  order.map((n) => joinedCols.find((c) => c.name === n) ?? columnOf(table, n))

/** 事業の年度の行の列（表の列と JOIN で引く列） */
export const PROJECT_YEAR_COLUMNS = ordered(PROJECT_YEAR_BASE, PROJECT_YEAR_JOINED, [
  'project_year_id', 'project_id', 'jurisdiction_code', 'fiscal_year', 'name', 'account_name', 'kan_name', 'kou_name', 'moku_name',
  'initial_expenditure_detail_id', 'settlement_expenditure_detail_id', 'initial_expenditure_subject_id', 'settlement_expenditure_subject_id',
  'budget_yen', 'settled_yen',
])
/** 事業の行の列（表の列と JOIN で引く列） */
export const PROJECT_COLUMNS = ordered(PROJECT_TABLE, PROJECT_JOINED, [
  'project_id', 'jurisdiction_code', 'name', 'account_name', 'first_year', 'first_year_kind', 'last_year', 'last_year_kind', 'parent_project_id',
])

/** 事業の年度を事業の列（始め・終え・親）でも絞るための列。値は project にだけあり、検索の中で JOIN して引く（同じ事業の集約の中） */
export const PROJECT_FILTER_COLUMNS = ['first_year', 'first_year_kind', 'last_year', 'last_year_kind', 'parent_project_id'] as const

/**
 * 事業の年度が指す内訳 a の行と、その科目・根・親・祖父母の JOIN（a は i か s）。内訳の検索の副問い合わせ（DETAIL_TABLE）を
 * LEFT JOIN すると SQLite が内訳の全行を作ってしまうので、表を直に JOIN する。
 */
const lineOf = (a: 'i' | 's', id: string) => {
  const path = pathExprs(`${a}k`, `${a}p`, `${a}g`)
  return {
    join: `LEFT JOIN expenditure_detail ${a} ON ${a}."detail_id" = ${id}
LEFT JOIN expenditure_subject ${a}k ON ${a}k."subject_id" = ${a}."subject_id"
LEFT JOIN expenditure ${a}e ON ${a}e."expenditure_id" = ${a}k."expenditure_id"
LEFT JOIN expenditure_subject ${a}p ON ${a}p."subject_id" = ${a}k."parent_subject_id"
LEFT JOIN expenditure_subject ${a}g ON ${a}g."subject_id" = ${a}p."parent_subject_id"`,
    name: `${a}."name"`,
    account_name: `${a}e."account_name"`,
    kan_name: path.kan_name,
    kou_name: path.kou_name,
    moku_name: path.moku_name,
  }
}
const lines = () => ({ i: lineOf('i', 'y."initial_expenditure_detail_id"'), s: lineOf('s', 'y."settlement_expenditure_detail_id"') })

/** 事業の年度の行を組む SELECT（y が事業の年度、p が事業、i・s が当初予算・決算の内訳）。extra は足す列 */
// 結び方は2つ。既定は事業 p を外側に固定する（CROSS JOIN）。自由にすると SQLite（D1 は統計を持たない）は年度の索引で全自治体の
// その年度の事業の年度を先に読み、自治体の条件を後から当てるので、1自治体の検索が全国分を読む（2026-11-15 に D1 が overloaded になった）。
// p を先にすると、自治体・親・事業の ID の索引で事業を絞り、事業の年度は (project_id, fiscal_year) の索引で引く。
// 事業の年度の ID・内訳の ID で絞るときだけは p を先にすると全国の事業をなめるので、y を外側にし、年度の索引は使わせない（+）
type ProjectYearJoin = 'project-first' | 'year-first'
const projectYearSelect = (extra = '', join: ProjectYearJoin = 'project-first') => {
  const { i, s } = lines()
  return `SELECT y."project_year_id", p."project_id", p."jurisdiction_code", ${join === 'year-first' ? '+' : ''}y."fiscal_year" AS "fiscal_year",
  COALESCE(${i.name}, ${s.name}) AS "name", COALESCE(${i.account_name}, ${s.account_name}) AS "account_name",
  COALESCE(${i.kan_name}, ${s.kan_name}) AS "kan_name", COALESCE(${i.kou_name}, ${s.kou_name}) AS "kou_name", COALESCE(${i.moku_name}, ${s.moku_name}) AS "moku_name",
  y."initial_expenditure_detail_id", y."settlement_expenditure_detail_id",
  i."subject_id" AS "initial_expenditure_subject_id", s."subject_id" AS "settlement_expenditure_subject_id",
  i."amount_yen" AS "budget_yen", s."amount_yen" AS "settled_yen"${extra}
FROM ${join === 'year-first' ? `${PROJECT_YEAR_BASE} y CROSS JOIN ${PROJECT_TABLE} p` : `${PROJECT_TABLE} p CROSS JOIN ${PROJECT_YEAR_BASE} y`} ON y."project_id" = p."project_id"
${i.join}
${s.join}`
}


/** 事業の年度を ID で引く副問い合わせ（事業の年度を外側にする。検索の2文目） */
const PROJECT_YEAR_BY_ID = `(${projectYearSelect('', 'year-first')})`

/** 事業の年度（JOIN した後の行）。FROM に置く副問い合わせ */
export const PROJECT_YEAR_TABLE = viewOf('project_years', `(${projectYearSelect()})`, primaryKeyOf(PROJECT_YEAR_BASE), PROJECT_YEAR_COLUMNS)

const projectYearSearch = (join: ProjectYearJoin): FiscalTable => {
  const extra = [...PROJECT_FILTER_COLUMNS.map((n) => columnOf(PROJECT_TABLE, n)), ...COFOG_CODE_COLUMNS]
  const columns = [...PROJECT_YEAR_COLUMNS, ...extra]
  const select = PROJECT_FILTER_COLUMNS.map((n) => `, p."${n}"`).join('') + `, ik."cofog_code" AS "initial_cofog_code", sk."cofog_code" AS "settlement_cofog_code"`
  return viewOf('project_years', `(${projectYearSelect(select, join)})`, primaryKeyOf(PROJECT_YEAR_BASE), columns)
}

/** 事業の年度の検索の対象。行は事業の年度の列だけを返し、条件には事業の列と科目の COFOG も使える */
export const PROJECT_YEAR_SEARCH = projectYearSearch('project-first')
/** 事業の年度の ID・内訳の ID で絞る検索の対象（事業の年度を外側にする）。列は PROJECT_YEAR_SEARCH と同じ */
export const PROJECT_YEAR_SEARCH_BY_YEAR_KEY = projectYearSearch('year-first')
/** 事業の年度の表の索引で引ける列。where にこの列の eq があれば PROJECT_YEAR_SEARCH_BY_YEAR_KEY で探す */
export const PROJECT_YEAR_KEY_COLUMNS = ['project_year_id', 'initial_expenditure_detail_id', 'settlement_expenditure_detail_id'] as const

/** 事業の名前・会計を引く、最新の年度の行（事業 p の副問い合わせ） */
const latestOf = (field: 'name' | 'account_name') => {
  const { i, s } = lines()
  return `(SELECT COALESCE(${i[field]}, ${s[field]}) FROM ${PROJECT_YEAR_BASE} y
  ${i.join}
  ${s.join}
  WHERE y."project_id" = p."project_id" ORDER BY y."fiscal_year" DESC LIMIT 1)`
}

/** 事業（JOIN した後の行）。FROM に置く副問い合わせ */
export const PROJECT_VIEW = `(SELECT p."project_id", p."jurisdiction_code",
  ${latestOf('name')} AS "name", ${latestOf('account_name')} AS "account_name",
  p."first_year", p."first_year_kind", p."last_year", p."last_year_kind", p."parent_project_id"
FROM ${PROJECT_TABLE} p)`
export const PROJECT_SELECT_LIST = selectList(PROJECT_COLUMNS)

// 行。表（columns.json）の列と、表に写さず JOIN で引く列（上の PROJECT_COLUMNS・PROJECT_YEAR_COLUMNS）。
// 列の集合・型・null の可否・accepted_values は model.test.ts が照合する。

export const ProjectRow = z
  .strictObject(
    described(PROJECT_COLUMNS, {
      project_id: z.string(),
      jurisdiction_code: z.string(),
      name: z.string(),
      account_name: z.string(),
      first_year: z.int(),
      first_year_kind: z.enum(['confirmed', 'before_coverage']),
      last_year: z.int().nullable(),
      last_year_kind: z.enum(['confirmed', 'latest', 'unknown']),
      parent_project_id: z.string().nullable(),
    })
  )
  .meta({ id: 'ProjectRow', description: '事業（予算書・決算書の事業の行を年度をまたいでつないだもの。つなぎ方は風土記の判断）。' })

export const ProjectYearRow = z
  .strictObject(
    described(PROJECT_YEAR_COLUMNS, {
      project_year_id: z.string(),
      project_id: z.string(),
      jurisdiction_code: z.string(),
      fiscal_year: z.int(),
      name: z.string(),
      account_name: z.string(),
      kan_name: z.string().nullable(),
      kou_name: z.string().nullable(),
      moku_name: z.string().nullable(),
      initial_expenditure_detail_id: z.string().nullable(),
      settlement_expenditure_detail_id: z.string().nullable(),
      initial_expenditure_subject_id: z.string().nullable(),
      settlement_expenditure_subject_id: z.string().nullable(),
      budget_yen: z.int().nullable(),
      settled_yen: z.int().nullable(),
    })
  )
  .meta({ id: 'ProjectYearRow', description: '事業の1年度（当初予算と決算の事業の行）。' })

export type ProjectRow = z.infer<typeof ProjectRow>
export type ProjectYearRow = z.infer<typeof ProjectYearRow>


const Y = PROJECT_YEAR_TABLE

/** 事業と、その年度・直下の事業 */
export async function getProject(ctx: Ctx, input: { project_id: string }): Promise<{ project: ProjectRow; years: ProjectYearRow[]; children: ProjectRow[] }> {
  const { db } = ctx
  const id = input.project_id
  const [root, years, children] = await db.batch([
    db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" = ?`).bind(id),
    db.prepare(`SELECT ${Y.selectList} FROM ${Y.table} WHERE "project_id" = ? ORDER BY "fiscal_year"`).bind(id),
    db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "parent_project_id" = ? ORDER BY "name", "project_id" LIMIT ?`).bind(id, MAX_CHILDREN),
  ])
  const r = root!.results[0]
  if (!r) throw new ApiError(404, 'NOT_FOUND', `事業が見つかりません: ${id}`)
  return {
    project: toRow(PROJECT_COLUMNS, r),
    years: years!.results.map((y) => toRow(Y.columns, y)),
    children: children!.results.map((c) => toRow(PROJECT_COLUMNS, c)),
  } as { project: ProjectRow; years: ProjectYearRow[]; children: ProjectRow[] }
}

/** 事業の年度を探す。条件には事業の始め・終え・親も使える（検索の中で事業と JOIN する）。行の事業は projects で返す */
export async function searchProjects(ctx: Ctx, input: SearchQuery): Promise<{ project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }> {
  const byYearKey = PROJECT_YEAR_KEY_COLUMNS.some((c) => (input.where as Record<string, { eq?: unknown } | undefined> | undefined)?.[c]?.eq !== undefined)
  // 2段で読む。1文目は条件と並びで頁の年度の ID だけを選び（名前・款項目の JOIN を全候補に走らせない）、2文目でその行を ID で引く。
  // 狛江 R7 の一覧（11件）で、1文で読むと 18,024 行、2段だと 12,974 + 143 行（2026-11-30 本番 D1）
  const { rows: keys, next_page_token } = await searchRows(byYearKey ? PROJECT_YEAR_SEARCH_BY_YEAR_KEY : PROJECT_YEAR_SEARCH, null, ctx, input, { keysOnly: true })
  const yearIds = keys.map((k) => k.project_year_id as string)
  const { db } = ctx
  const yearRows = yearIds.length
    ? (await db.prepare(`SELECT ${Y.selectList} FROM ${PROJECT_YEAR_BY_ID} WHERE "project_year_id" IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(yearIds)).all()).results
    : []
  const byId = new Map(yearRows.map((r) => [r.project_year_id as string, r]))
  const years = yearIds.flatMap((id) => (byId.has(id) ? [Object.fromEntries(Y.columns.map((c) => [c.name, (byId.get(id) as Record<string, unknown>)[c.name] ?? null]))] : []))
  const ids = [...new Set(years.map((r) => r.project_id as string))].sort()
  const chunks = Array.from({ length: Math.ceil(ids.length / MAX_BINDS) }, (_, i) => ids.slice(i * MAX_BINDS, (i + 1) * MAX_BINDS))
  const found = chunks.length
    ? await db.batch(chunks.map((c) => db.prepare(`SELECT ${PROJECT_SELECT_LIST} FROM ${PROJECT_VIEW} WHERE "project_id" IN (${c.map(() => '?').join(', ')}) ORDER BY "project_id"`).bind(...c)))
    : []
  const projects = found.flatMap((r) => r.results.map((p) => toRow(PROJECT_COLUMNS, p as Record<string, unknown>)))
  return { project_years: years, projects, next_page_token } as { project_years: ProjectYearRow[]; projects: ProjectRow[]; next_page_token: string | null }
}
