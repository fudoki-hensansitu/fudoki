import { dynamicTool, jsonSchema } from 'ai'
import type { ViewData } from '../../chat/views/schema'
import { reiwa } from '../../jurisdiction/types'
import { yearTabPath } from '../app-data'
import type { Breakdown, SubjectLevel } from '../api-types'
import type { Env } from '../env'
import { loadCatalogEntry } from '../jurisdiction'
import { apiCall, FudokiApiError, pageOf, type ApiCall, type WebOpInput, type WebOpOutput } from '../fudoki-api'
import { fetchExpenditures, fetchJurisdictions, fetchPaths, type Expenditure, type Jurisdiction, type SubjectPath } from '../subject-path'
import { jurisdictionCodeOf, parentOf } from '../../resource-name'
import { logError } from '../log'
import { toModelOutput, viewError, viewResult } from './result'

export const SHOW_EXPENDITURE_TABLE_TOOL = 'show_expenditure_table'

const MAX_ROWS = 50

const LEVEL_LABELS: Record<SubjectLevel, string> = { kan: '款', kou: '項', moku: '目' }
const BREAKDOWN_LABELS: Record<Breakdown, string> = { project: '事業', setsu: '節', other: 'その他' }

const DESCRIPTION =
  '科目（search_expenditure_subjects）か内訳（search_expenditure_details）の検索を同じ引数で引き直し、結果を表で利用者の画面に描く。' +
  `事業や科目を一覧で見せる方が文より分かりやすいときに使う。tool に検索の tool の名前、arguments にその tool に渡す引数（同じ形）を渡す。表は ${MAX_ROWS} 行まで。` +
  '続きを見せるときは、結果の next_page_token を arguments.page_token に入れて呼び直す。'

type Table = 'search_expenditure_subjects' | 'search_expenditure_details'
type Row = ViewData<'expenditure_table'>['groups'][number]['rows'][number]
type Origins = WebOpOutput<'search_expenditure_subjects'>['origins']
type Subject = WebOpOutput<'search_expenditure_subjects'>['subjects'][number]
type Detail = WebOpOutput<'search_expenditure_details'>['details'][number]

const AMOUNT_LABEL = { settlement: '決算額', initial: '当初予算額' } as const
const DOC_LABEL = { settlement: '決算', initial: '当初予算' } as const

const yenText = (yen: number | null) => (yen == null ? '金額なし' : `${yen.toLocaleString('ja-JP')}円`)

function urlOf(origins: Origins, n: { origin_id: string; location: Parameters<typeof pageOf>[0] }) {
  const url = origins.find((o) => o.origin_id === n.origin_id)?.url
  const page = pageOf(n.location)
  return url ? (page ? `${url}#page=${page}` : url) : null
}

type Kind = 'settlement' | 'initial'
type Resolved = { paths: Map<string, SubjectPath>; expenditures: Map<string, Expenditure>; places: Map<string, Jurisdiction> }

const subjectOf = (r: Subject | Detail) => ('subject' in r ? r.subject : r.name)

async function resolve(call: ApiCall, rows: (Subject | Detail)[], kind: Kind, years: { min: number; max: number }): Promise<Resolved> {
  const [paths, expenditures, places] = await Promise.all([
    fetchPaths(call, rows.map((r) => ({ subject: subjectOf(r), document_kind: kind, fiscal_year: years }))),
    fetchExpenditures(call, rows.map((r) => parentOf(r.name))),
    fetchJurisdictions(call, rows.map((r) => parentOf(parentOf(r.name)))),
  ])
  return { paths, expenditures, places }
}

const placeOf = (x: Resolved, e: Expenditure) => x.places.get(parentOf(e.name))?.display_name ?? jurisdictionCodeOf(e.name)
const rootOf = (x: Resolved, r: Subject | Detail) => x.expenditures.get(parentOf(r.name))

function scope(rows: (Subject | Detail)[], x: Resolved) {
  const roots = rows.map((r) => rootOf(x, r))
  const places = new Set(rows.map((r) => jurisdictionCodeOf(r.name)))
  const years = new Set(roots.map((e) => e?.fiscal_year))
  const mixed = places.size > 1 || years.size > 1
  const where = (r: Subject | Detail) => {
    const e = rootOf(x, r)
    return mixed && e ? `${placeOf(x, e)} ${reiwa(e.fiscal_year)}` : null
  }
  return { mixed, single: !mixed ? roots[0] : undefined, where }
}

function subjectRows(rows: Subject[], origins: Origins, paths: Resolved['paths'], where: (r: Subject) => string | null): Row[] {
  return rows.map((r) => {
    const p = paths.get(r.name)
    return {
      name: r.display_name,
      level: LEVEL_LABELS[r.level],
      under: r.level === 'kan' ? null : r.level === 'kou' ? (p?.kan.name ?? null) : [p?.kan.name, p?.kou?.name].filter(Boolean).join(' › ') || null,
      department: null,
      yen: r.amount_yen,
      url: urlOf(origins, r),
      where: where(r),
    }
  })
}

function detailGroups(rows: Detail[], origins: Origins, paths: Resolved['paths'], where: (r: Detail) => string | null) {
  const names = new Map(rows.map((r) => [r.name, r.display_name]))
  const groups = new Map<Detail['breakdown']['kind'], Row[]>()
  for (const r of rows) {
    const kind = r.breakdown.kind
    const list = groups.get(kind) ?? groups.set(kind, []).get(kind)!
    const p = paths.get(r.subject)
    list.push({
      name: r.display_name,
      level: null,
      under: (r.parent_detail ? names.get(r.parent_detail) : undefined) ?? p?.moku?.name ?? p?.kou?.name ?? p?.kan.name ?? null,
      department: r.department && !r.display_name.includes(r.department) ? r.department : null,
      yen: r.amount_yen,
      url: urlOf(origins, r),
      where: where(r),
    })
  }
  return [...groups].map(([b, list]) => ({ heading: b === 'other' ? 'その他の内訳' : `${BREAKDOWN_LABELS[b]}で分けた内訳`, rows: list }))
}

async function pagePath(env: Env, e: Expenditure) {
  const entry = await loadCatalogEntry(env, jurisdictionCodeOf(e.name)).catch((err) => {
    logError(err)
    return null
  })
  return entry ? yearTabPath(entry, e.fiscal_year, e.document_kind) : null
}

export function showExpenditureTableTool(env: Env) {
  return dynamicTool({
    description: DESCRIPTION,
    inputSchema: jsonSchema({
      type: 'object',
      properties: {
        tool: { type: 'string', enum: ['search_expenditure_subjects', 'search_expenditure_details'] },
        arguments: { type: 'object', description: '検索の tool に渡す引数（parent・document_kind・fiscal_year・where・order_by・page_token）' },
      },
      required: ['tool', 'arguments'],
      additionalProperties: false,
    }),
    execute: async (input) => {
      const { tool, arguments: args } = input as { tool: Table; arguments: Record<string, unknown> }
      const query = { ...args, page_size: Math.min(Number(args.page_size) || MAX_ROWS, MAX_ROWS) }
      try {
        const call = apiCall(env)
        const r =
          tool === 'search_expenditure_subjects'
            ? { kind: 'subjects' as const, ...(await call(tool, query as WebOpInput<typeof tool>)) }
            : { kind: 'details' as const, ...(await call(tool, query as WebOpInput<typeof tool>)) }
        const rows: (Subject | Detail)[] = r.kind === 'subjects' ? r.subjects : r.details
        if (rows.length === 0) return viewError('条件に合う行がありません。条件を見直してください')
        const docKind = args.document_kind as Kind
        const resolved = await resolve(call, rows, docKind, args.fiscal_year as { min: number; max: number })
        const s = scope(rows, resolved)
        const groups = r.kind === 'subjects' ? [{ heading: null, rows: subjectRows(r.subjects, r.origins, resolved.paths, s.where) }] : detailGroups(r.details, r.origins, resolved.paths, s.where)
        const what = r.kind === 'subjects' ? '科目' : '内訳'
        const title = s.single ? `${placeOf(resolved, s.single)} ${reiwa(s.single.fiscal_year)} ${DOC_LABEL[docKind]}の${what}` : `${what}（${DOC_LABEL[docKind]}）`
        const hasMore = !!r.next_page_token
        const message = [
          `利用者の画面に表（${rows.length}行${hasMore ? '、続きあり' : ''}）を描きました。表の行を文で繰り返さず、問いへの答えと要点だけを短く書いてください。` +
            (groups.length > 1 ? '分け方（事業・節など）の違う内訳は同じ支出の別の切り口なので、足さないでください。' : ''),
          hasMore ? `続きを見せるときは arguments.page_token に次の値を入れて呼び直してください: ${r.next_page_token}` : '',
          ...groups.flatMap((g) => [g.heading ? `# ${g.heading}` : '', ...g.rows.map((x) => `${x.where ? `${x.where} ` : ''}${x.under ? `${x.under} › ` : ''}${x.name}: ${yenText(x.yen)}`)]).filter(Boolean),
        ].filter(Boolean).join('\n')
        return viewResult(message, {
          kind: 'expenditure_table',
          v: 1,
          data: { table: r.kind, title, amountLabel: AMOUNT_LABEL[docKind], groups, hasMore, path: s.single ? await pagePath(env, s.single) : null },
        })
      } catch (e) {
        if (e instanceof FudokiApiError && e.status === 400) return viewError(`検索の引数が正しくありません: ${e.message}`)
        logError(e)
        return viewError('風土記の API から読めませんでした')
      }
    },
    toModelOutput,
  })
}
