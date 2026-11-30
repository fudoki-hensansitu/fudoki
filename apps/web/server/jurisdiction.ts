// 自治体の個別ページのデータ。apps/api（Service Binding）の歳出の検索から、決算の款・事業・お金の流れを組む。
// 金額は API が返した円をそのまま持つ。足すのは「同じ年度・会計の款（兄弟）の和」だけで、api の sum_rules に従う
import { type Drill, type FlowDepth, type Line, type Moku, type PageData, type Population, type Setsu } from '../jurisdiction/types'
import { cofogFlowOf } from '../jurisdiction/cofog-flow'
import type { Env } from './env'
import { apiCall, FudokiApiError, type WebOpInput, type WebOpOutput } from './fudoki-api'
import { jurisdictionPath } from '../jurisdiction/path'
import { loadPopulations } from './population'

export const ACCOUNT = '一般会計'
/** 推移に出す最大の年数。API の fiscal_year の幅は 5 年以内 */
const MAX_YEARS = 5

/** apps/api の操作を内部の RPC で呼ぶ（server/fudoki-api.ts）。型は api の操作の schema（@fudoki/api/rpc）から来る */
type SearchBody = WebOpInput<'search_expenditure_subjects'>
type Where = NonNullable<SearchBody['where']>

const searchSubjects = (env: Env, json: SearchBody) => apiCall(env)('search_expenditure_subjects', json)
const searchDetails = (env: Env, json: SearchBody) => apiCall(env)('search_expenditure_details', json)

/** 科目の表（款・項・目）の1行 */
type ApiSubject = WebOpOutput<'search_expenditure_subjects'>['subjects'][number]
/** 内訳の表の1行。breakdown は分け方（事業・節・その他） */
type ApiDetail = WebOpOutput<'search_expenditure_details'>['details'][number]
export interface CatalogEntry {
  code: string
  name: string
  prefecture: string
  /** 一般会計の決算がある年度（西暦、古い順） */
  settlementYears: number[]
  /** 一般会計の当初予算がある年度（西暦、古い順） */
  initialYears: number[]
  /** 資料の種類・年度ごとに収録した会計の名前（一般会計と特別会計） */
  accounts?: Record<DocumentKind, Record<string, string[]>>
  /** 事業評価を収録した年度（評価した事業を行った年度、古い順） */
  evaluationYears: number[]
  officialUrl: string | null
  /** いちばん新しい基準日の住民基本台帳人口 */
  population: Population | null
  /** 住民基本台帳人口の全基準日（古い順） */
  populations: Population[]
}

const amount = (n: { amount_yen: number | null }) => ({ yen: n.amount_yen ?? 0, ...(n.amount_yen === null ? { amountMissing: true as const } : {}) })
/** 出典の URL（origin_id → url）。検索の応答の origins から作る */
type OriginUrls = Map<string, string>
/** 行が印字された出典の頁の URL。PDF は頁つき（#page=）。出典の分からない行は付けない */
const srcOf = (n: { origin_id: string; source_page?: number | null }, origins?: OriginUrls) => {
  const url = origins?.get(n.origin_id)
  return url ? { src: n.source_page ? `${url}#page=${n.source_page}` : url } : {}
}
const line = (n: ApiSubject, origins?: OriginUrls): Line => ({ id: n.subject_id, name: n.name, ...amount(n), ...srcOf(n, origins) })

type ApiJurisdiction = WebOpOutput<'list_jurisdictions'>['jurisdictions'][number]
type ApiExpenditure = WebOpOutput<'list_expenditures'>['expenditures'][number]
type ApiEvaluation = WebOpOutput<'list_evaluations'>['evaluations'][number]

/** next_page_token が尽きるまで読む */
async function readAll<T>(page: (token?: string) => Promise<{ next_page_token: string | null; items: T[] }>): Promise<T[]> {
  const out: T[] = []
  let token: string | undefined
  do {
    const r = await page(token)
    out.push(...r.items)
    token = r.next_page_token ?? undefined
  } while (token)
  return out
}

/** 自治体の一覧（自治体の表だけ）。1回で最大の件数（api の MAX_JURISDICTION_PAGE_SIZE）を取り、ページ送りを減らす */
const readJurisdictions = (env: Env, prefectureCode?: string) =>
  readAll((token) =>
    apiCall(env)('list_jurisdictions', { page_size: 100, ...(prefectureCode ? { prefecture_code: prefectureCode } : {}), ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.jurisdictions, next_page_token: r.next_page_token }))
  )
/** 収録した歳出の資料（資料×会計）。code を渡すとその自治体だけ */
const readExpenditures = (env: Env, code?: string) =>
  readAll((token) =>
    apiCall(env)('list_expenditures', { page_size: 1000, ...(code ? { jurisdiction_code: code } : {}), ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.expenditures, next_page_token: r.next_page_token }))
  )
/** 収録した事業評価の年度。code を渡すとその自治体だけ */
const readEvaluations = (env: Env, code?: string) =>
  readAll((token) =>
    apiCall(env)('list_evaluations', { page_size: 1000, ...(code ? { jurisdiction_code: code } : {}), ...(token ? { page_token: token } : {}) }).then((r) => ({ items: r.evaluations, next_page_token: r.next_page_token }))
  )

const groupBy = <T extends { jurisdiction_code: string }>(rows: T[]) => {
  const out = new Map<string, T[]>()
  for (const r of rows) out.set(r.jurisdiction_code, [...(out.get(r.jurisdiction_code) ?? []), r])
  return out
}

/** API の自治体の1件と、その自治体の歳出の資料・事業評価を、頁が使う形にする。人口は web の D1 から足す */
function toCatalogEntry(j: Pick<ApiJurisdiction, 'jurisdiction_code' | 'name' | 'prefecture_name' | 'official_url'>, expenditures: ApiExpenditure[], evaluations: ApiEvaluation[], populations: Population[]): CatalogEntry {
  const general = (kind: DocumentKind) => [...new Set(expenditures.filter((e) => e.document_kind === kind && e.account_name === ACCOUNT).map((e) => e.fiscal_year))].sort((a, b) => a - b)
  const accountsOf = (kind: DocumentKind) => {
    const out: Record<string, string[]> = {}
    for (const e of expenditures) if (e.document_kind === kind && !(out[String(e.fiscal_year)] ??= []).includes(e.account_name)) out[String(e.fiscal_year)]!.push(e.account_name)
    return out
  }
  return {
    code: j.jurisdiction_code,
    name: j.name,
    prefecture: j.prefecture_name,
    settlementYears: general('settlement'),
    initialYears: general('initial'),
    accounts: { initial: accountsOf('initial'), settlement: accountsOf('settlement') },
    evaluationYears: [...new Set(evaluations.map((e) => e.fiscal_year))].sort((a, b) => a - b),
    officialUrl: j.official_url,
    population: populations.at(-1) ?? null,
    populations,
  }
}

/** 全自治体と収録範囲（自治体の一覧・歳出の資料・事業評価の年度）。一覧が要る頁（ホーム・町の検索・sitemap）が使う */
export async function loadCatalog(env: Env): Promise<CatalogEntry[]> {
  const [rows, expenditures, evaluations] = await Promise.all([readJurisdictions(env), readExpenditures(env), readEvaluations(env)])
  const populations = await loadPopulations(env, rows.map((j) => j.jurisdiction_code))
  const exp = groupBy(expenditures)
  const evals = groupBy(evaluations)
  return rows.map((j) => toCatalogEntry(j, exp.get(j.jurisdiction_code) ?? [], evals.get(j.jurisdiction_code) ?? [], populations.get(j.jurisdiction_code) ?? []))
}

/** 都道府県の自治体の名前とコード（自治体の頁の近隣）。収録の範囲は読まない */
export async function loadPrefectureJurisdictions(env: Env, prefectureCode: string): Promise<{ code: string; name: string }[]> {
  return (await readJurisdictions(env, prefectureCode)).map((j) => ({ code: j.jurisdiction_code, name: j.name }))
}

/** 1つの自治体と収録範囲（自治体・その歳出の資料・事業評価の年度を並べて読む）。無いコードは null */
export async function loadCatalogEntry(env: Env, code: string): Promise<CatalogEntry | null> {
  const [j, expenditures, evaluations, populations] = await Promise.all([
    apiCall(env)('get_jurisdiction', { jurisdiction_code: code }).catch((e) => {
      if (e instanceof FudokiApiError && e.status === 404) return null
      throw e
    }),
    readExpenditures(env, code),
    readEvaluations(env, code),
    loadPopulations(env, [code]),
  ])
  if (!j) return null
  return toCatalogEntry(j, expenditures, evaluations, populations.get(code) ?? [])
}

/** 検索の続きを最後まで引く。科目の表と内訳の表のどちらにも使う */
/** 資料の種類。決算か当初予算か。決算の無い年度だけ当初予算を読む */
export type DocumentKind = 'settlement' | 'initial'

async function searchAll<K extends 'subjects' | 'details'>(env: Env, table: K, code: string, year: number, where: Record<string, unknown>, documentKind: DocumentKind = 'settlement', account: string = ACCOUNT, /** 渡せば応答の出典の URL を足す */ origins?: OriginUrls): Promise<(K extends 'subjects' ? ApiSubject : ApiDetail)[]> {
  const out: (ApiSubject | ApiDetail)[] = []
  let token: string | undefined
  do {
    const body: SearchBody = {
      document_kind: documentKind,
      fiscal_year: { min: year, max: year },
      where: { jurisdiction_code: { eq: [code] }, account_name: { eq: [account] }, ...where } as Where,
      order_by: [{ column: 'amount_yen', desc: true }],
      page_size: 1000,
      ...(token ? { page_token: token } : {}),
    }
    const r = table === 'subjects' ? await searchSubjects(env, body) : await searchDetails(env, body)
    out.push(...('subjects' in r ? r.subjects : r.details))
    for (const o of r.origins) origins?.set(o.origin_id, o.url)
    token = r.next_page_token ?? undefined
  } while (token)
  return out as (K extends 'subjects' ? ApiSubject : ApiDetail)[]
}

const byAmount = (a: { amount_yen: number | null }, b: { amount_yen: number | null }) => (b.amount_yen ?? 0) - (a.amount_yen ?? 0)

/** 目の内訳として出す分け方。節があれば節、無ければ事業（備考・説明の欄）。分け方の違う内訳は混ぜない */
const pickBreakdown = (byBreakdown: Record<string, ApiDetail[]>) => byBreakdown['節']?.length ? byBreakdown['節'] : (byBreakdown['事業'] ?? [])

/** 事業の行（内訳の ID）から事業の ID。お金の流れの表で事業の行を出したときに、ブラウザがその行の分だけ読む。
 * 事業の年度の表の内訳の ID の索引で引く（年度の事業を全件読むと品川で約 9 秒かかった） */
export async function loadProjectIdsByDetail(env: Env, code: string, year: number, kind: DocumentKind, detailIds: string[]): Promise<Record<string, string>> {
  const column = kind === 'initial' ? 'initial_expenditure_detail_id' : 'settlement_expenditure_detail_id'
  // 年度・自治体の条件と合わせても API の bind 上限（90）に収まる件数
  const chunks = Array.from({ length: Math.ceil(detailIds.length / 50) }, (_, i) => detailIds.slice(i * 50, (i + 1) * 50))
  // 区切った分の一部が読めなくても、読めた分は返す（読めなかった行はブラウザが後で読み直す）。全部読めなければ失敗にする
  const pages = await Promise.allSettled(chunks.map((ids) => apiCall(env)('search_projects', { fiscal_year: { min: year, max: year }, where: { jurisdiction_code: { eq: [code] }, [column]: { eq: ids } }, page_size: ids.length })))
  const done = pages.flatMap((p) => (p.status === 'fulfilled' ? [p.value] : []))
  if (!done.length) throw (pages[0] as PromiseRejectedResult).reason
  const out: Record<string, string> = {}
  for (const r of done) for (const y of r.project_years) if (y[column]) out[y[column]] = y.project_id
  return out
}

/** 目の直下の内訳（節、無ければ事業）。目の id ごとに大きい順 */
export async function loadSetsuByMoku(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<Map<string, Setsu[]>> {
  return (await loadMokuBreakdowns(env, code, year, mokuIds, kind, account)).setsu
}

/** 目の直下の内訳。setsu は節（無ければ事業）、projects は節と並んで印字された事業（節が無く setsu に事業を入れた目では空）。目の id ごとに大きい順 */
export async function loadMokuBreakdowns(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<{ setsu: Map<string, Setsu[]>; projects: Map<string, Setsu[]> }> {
  const setsuByMoku = new Map<string, Setsu[]>()
  const projectsByMoku = new Map<string, Setsu[]>()
  // 年度・資料・自治体・会計・分け方・深さの条件と合わせても API の bind 上限（90）に収まる件数。区切った分は並べて読む
  const chunks = Array.from({ length: Math.ceil(mokuIds.length / 50) }, (_, i) => mokuIds.slice(i * 50, (i + 1) * 50))
  const origins: OriginUrls = new Map()
  const pages = await Promise.all(chunks.map((ids) => searchAll(env, 'details', code, year, { depth: { eq: [1] }, breakdown: { eq: ['節', '事業'] }, subject_id: { eq: ids } }, kind, account, origins)))
  for (const rows of pages) {
    const groups = new Map<string, Record<string, ApiDetail[]>>()
    for (const n of rows) {
      const byBreakdown = groups.get(n.subject_id) ?? {}
      ;(byBreakdown[n.breakdown] ??= []).push(n)
      groups.set(n.subject_id, byBreakdown)
    }
    // 事業の行は内訳の ID を添え、事業の ID は表がその行を出したときに読む（loadProjectIdsByDetail）
    const toSetsu = (n: ApiDetail): Setsu => ({ name: n.name, ...amount(n), ...(n.expenditure_setsu_id ? { setsuId: n.expenditure_setsu_id } : {}), ...(n.breakdown === '事業' ? { detailId: n.detail_id } : {}), ...srcOf(n, origins) })
    for (const [moku, byBreakdown] of groups) {
      const picked = pickBreakdown(byBreakdown)
      setsuByMoku.set(moku, [...picked].sort(byAmount).map(toSetsu))
      if (picked !== byBreakdown['事業'] && byBreakdown['事業']?.length) projectsByMoku.set(moku, [...byBreakdown['事業']].sort(byAmount).map(toSetsu))
    }
  }
  return { setsu: setsuByMoku, projects: projectsByMoku }
}

/** すべての款を同じ深さで表示する。節は目の直下の内訳を取り、分け方の違う数字を混ぜない。 */
export async function loadFlow(env: Env, code: string, year: number, depth: FlowDepth = 'kou', kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<Drill[]> {
  return (await loadFlowParts(env, code, year, depth, kind, account)).drills
}

/** 款 → 項 → 目 の流れと、木に入らない（親の項の行が無い）目。分野の図は両方から組む（jurisdiction/cofog-flow.ts の cofogFlowOfDrills） */
export async function loadFlowParts(env: Env, code: string, year: number, depth: FlowDepth = 'kou', kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<{ drills: Drill[]; loose: Moku[] }> {
  const origins: OriginUrls = new Map()
  const subjects = await searchAll(env, 'subjects', code, year, { level: { eq: depth === 'kou' ? ['款', '項'] : ['款', '項', '目'] } }, kind, account, origins)
  const byParent = new Map<string, ApiSubject[]>()
  for (const n of subjects) {
    if (!n.parent_subject_id) continue
    const siblings = byParent.get(n.parent_subject_id) ?? []
    siblings.push(n)
    byParent.set(n.parent_subject_id, siblings)
  }
  const setsuByMoku = depth === 'setsu' ? await loadSetsuByMoku(env, code, year, subjects.filter((n) => n.level === '目').map((n) => n.subject_id), kind, account) : new Map<string, Setsu[]>()
  const placed = new Set<string>()
  const mokuOf = (m: ApiSubject, path: [string | null, string | null]): Moku => ({ ...line(m, origins), setsu: setsuByMoku.get(m.subject_id) ?? [], path, cofog: m.cofog_code ?? null })
  const drills = subjects.filter((n) => n.level === '款').sort(byAmount).map((kan) => ({
    kan: line(kan, origins),
    kou: (byParent.get(kan.subject_id) ?? []).filter((n) => n.level === '項').sort(byAmount).map((kou) => ({
      ...line(kou, origins),
      moku: (byParent.get(kou.subject_id) ?? []).filter((n) => n.level === '目').sort(byAmount).map((moku) => (placed.add(moku.subject_id), mokuOf(moku, [kan.name, kou.name]))),
    })),
  }))
  const loose = subjects.filter((n) => n.level === '目' && !placed.has(n.subject_id)).sort(byAmount).map((m) => mokuOf(m, [m.kan_name ?? null, m.kou_name ?? null]))
  return { drills, loose }
}

/** 歳入の目の直下の内訳（節）。目の id ごとに大きい順。歳入の節は収入の種類の区分で、歳出の節とは別のもの */
export async function loadRevenueSetsuByMoku(env: Env, code: string, year: number, mokuIds: string[], kind: DocumentKind): Promise<Map<string, Setsu[]>> {
  const setsuByMoku = new Map<string, Setsu[]>()
  // 歳出の節と同じく、ほかの条件と合わせて API の bind 上限（90）に収まる件数で区切り、並べて読む
  const chunks = Array.from({ length: Math.ceil(mokuIds.length / 50) }, (_, i) => mokuIds.slice(i * 50, (i + 1) * 50))
  const pages = await Promise.all(chunks.map(async (ids) => {
    const rows: RevenueDetail[] = []
    let token: string | undefined
    do {
      const r = await apiCall(env)('search_revenue_details', {
        document_kind: kind,
        fiscal_year: { min: year, max: year },
        where: { jurisdiction_code: { eq: [code] }, account_name: { eq: [ACCOUNT] }, depth: { eq: [1] }, subject_id: { eq: ids } } as WebOpInput<'search_revenue_details'>['where'],
        order_by: [{ column: 'amount_yen', desc: true }],
        page_size: 1000,
        ...(token ? { page_token: token } : {}),
      })
      rows.push(...r.details)
      token = r.next_page_token ?? undefined
    } while (token)
    return rows
  }))
  for (const n of pages.flat()) (setsuByMoku.get(n.subject_id) ?? setsuByMoku.set(n.subject_id, []).get(n.subject_id)!).push({ name: n.name, ...amount(n) })
  return setsuByMoku
}
type RevenueDetail = WebOpOutput<'search_revenue_details'>['details'][number]

/** 一般会計の歳入の款 → 項 → 目（歳出の流れと同じ形）。節は最初の画面に要らないので、loader が loadRevenueSetsuByMoku で後から足す。歳入の無い自治体・年度は空 */
export async function loadRevenueFlow(env: Env, code: string, year: number, kind: DocumentKind): Promise<Drill[]> {
  const subjects: RevenueSubject[] = []
  let token: string | undefined
  do {
    const r = await apiCall(env)('search_revenue_subjects', {
      document_kind: kind,
      fiscal_year: { min: year, max: year },
      where: { jurisdiction_code: { eq: [code] }, account_name: { eq: [ACCOUNT] } },
      order_by: [{ column: 'amount_yen', desc: true }],
      page_size: 1000,
      ...(token ? { page_token: token } : {}),
    })
    subjects.push(...r.subjects)
    token = r.next_page_token ?? undefined
  } while (token)
  const byParent = new Map<string, RevenueSubject[]>()
  for (const n of subjects) if (n.parent_subject_id) (byParent.get(n.parent_subject_id) ?? byParent.set(n.parent_subject_id, []).get(n.parent_subject_id)!).push(n)
  const lineOf = (n: RevenueSubject): Line => ({ id: n.subject_id, name: n.name, ...amount(n) })
  return subjects.filter((n) => n.level === '款').sort(byAmount).map((kan) => ({
    kan: lineOf(kan),
    kou: (byParent.get(kan.subject_id) ?? []).filter((n) => n.level === '項').sort(byAmount).map((kou) => ({
      ...lineOf(kou),
      moku: (byParent.get(kou.subject_id) ?? []).filter((n) => n.level === '目').sort(byAmount).map((m) => ({ ...lineOf(m), setsu: [] })),
    })),
  }))
}
type RevenueSubject = WebOpOutput<'search_revenue_subjects'>['subjects'][number]

const sumYen = (lines: { yen: number; amountMissing?: true }[]) => lines.reduce((s, l) => s + (l.amountMissing ? 0 : l.yen), 0)
/** 金額の印字が無い目を含む和は、印字された分だけの和であることを amountMissing で画面に伝える（一覧の総額と同じ扱い） */
const partial = (lines: { amountMissing?: true }[]) => (lines.some((l) => l.amountMissing) ? { amountMissing: true as const } : {})

/** 分野（COFOG の大分類）→ 中分類 → 目 の流れ（jurisdiction/cofog-flow.ts）。款・項は使わない。depth が kou なら目を返さない（全体図だけに使う） */
export async function loadCofogFlow(env: Env, code: string, year: number, depth: FlowDepth = 'kou', kind: DocumentKind = 'settlement', account: string = ACCOUNT): Promise<Drill[]> {
  const moku = await searchAll(env, 'subjects', code, year, { level: { eq: ['目'] } }, kind, account)
  const setsuByMoku = depth === 'setsu' ? await loadSetsuByMoku(env, code, year, moku.map((n) => n.subject_id), kind, account) : new Map<string, Setsu[]>()
  return cofogFlowOf(moku.map((m) => ({ ...line(m), setsu: setsuByMoku.get(m.subject_id) ?? [], path: [m.kan_name ?? null, m.kou_name ?? null], cofog: m.cofog_code ?? null })), depth !== 'kou')
}

/** 会計ごとの総額（款の和）。一般会計を先頭に、あとは金額の大きい順。印字の無い款を含む会計は amountMissing を付ける */
export async function loadAccountTotals(env: Env, code: string, year: number, kind: DocumentKind, accounts: string[]): Promise<{ name: string; yen: number; amountMissing?: true }[]> {
  // 会計ごとに呼ばず、全会計の款を1回の検索で読んで会計ごとに足す
  const kan = await searchAll(env, 'subjects', code, year, { account_name: { eq: accounts }, level: { eq: ['款'] } }, kind)
  const totals = accounts.map((account) => {
    const lines = kan.filter((n) => n.account_name === account).map((n) => amount(n))
    return { name: account, yen: sumYen(lines), ...partial(lines) }
  })
  return totals.filter((t) => t.yen > 0 || t.amountMissing).sort((a, b) => Number(b.name === ACCOUNT) - Number(a.name === ACCOUNT) || b.yen - a.yen)
}

/** その年度の当初予算（一般会計）の歳出の総額（款の和）。頁の題・説明文に書く。金額の欠けた款を含むものは amountMissing */
export async function loadBudgetTotal(env: Env, code: string, year: number): Promise<{ year: number; yen: number; amountMissing?: true }> {
  const kan = await searchAll(env, 'subjects', code, year, { level: { eq: ['款'] } }, 'initial')
  const lines = kan.map((n) => amount(n))
  return { year, yen: sumYen(lines), ...partial(lines) }
}

/** その年度の決算（一般会計）の歳出の総額（款の和）と分野（COFOG の大分類）の流れ。頁の題・説明文と OG 画像に書く */
export async function loadSettlementSummary(env: Env, code: string, year: number): Promise<{ year: number; yen: number; areas: { name: string; yen: number; other: boolean }[] }> {
  const [kan, flow] = await Promise.all([searchAll(env, 'subjects', code, year, { level: { eq: ['款'] } }), loadCofogFlow(env, code, year)])
  return { year, yen: sumYen(kan.map((n) => amount(n))), areas: areasOf(flow) }
}

/** 分野の流れから、金額のある分野を大きい順に（「その他」は最後）。cofogFlowOf の並びのまま */
export const areasOf = (flow: Drill[]) => flow.filter((f) => f.kan.yen > 0).map((f) => ({ name: f.kan.name, yen: f.kan.yen, other: f.kan.id === 'cofog-none' }))

/** 頁で見せる決算の年度（最新から MAX_YEARS 年）。sitemap も同じ年度だけを載せる */
export const shownSettlementYears = (settlementYears: number[]) => {
  const latest = settlementYears.at(-1)
  return latest === undefined ? [] : settlementYears.filter((year) => year >= latest - MAX_YEARS + 1)
}

/** 自治体の頁の、API を読まずにカタログの1件から決まる部分。金額（頁の題・説明文の headline）は loader が本文と一緒に足す */
export function pageBase(entry: CatalogEntry): Omit<PageData, 'prefecturePath' | 'prefectureLogo' | 'emblem' | 'neighbors'> | null {
  const settlementYears = shownSettlementYears(entry.settlementYears)
  const latest = settlementYears.at(-1)
  if (latest === undefined) return null
  return {
    code: entry.code,
    name: entry.name,
    path: jurisdictionPath(entry.code),
    prefecture: entry.prefecture,
    officialUrl: entry.officialUrl,
    population: entry.population,
    settlementYears,
    budgetYears: entry.initialYears.filter((y) => y > latest),
    initialYears: entry.initialYears,
  }
}

