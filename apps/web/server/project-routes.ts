import { readListPage, readProjectFull, readProjectOfId, type Kind, type ListQuery } from '../jurisdiction/app/api'
import type { Env, RateLimiter } from './env'
import { apiCall, FudokiApiError } from './fudoki-api'
import { clientIp, errorResponse, HttpError, json, rateLimit, readJson } from './http'
import { VIEW_RATE_LIMIT } from './limits'

const MAX_BODY_BYTES = 16 * 1024
const MAX_TEXT = 512
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CODE = /^\d{6}$/
const codeOf = (v: unknown) => {
  if (typeof v !== 'string' || !CODE.test(v)) throw invalid('自治体コードの形が違います')
  return v
}
const KINDS: readonly Kind[] = ['initial', 'settlement']
const FILTERS: readonly ListQuery['filter'][] = ['all', 'new', 'ended']

const COFOG = /^\d{2}(\.\d+){0,2}$/
const isCofogList = (v: unknown) => Array.isArray(v) && v.length <= 100 && v.every((c) => typeof c === 'string' && COFOG.test(c))

const invalid = (message: string) => new HttpError(400, 'INVALID_ARGUMENT', message)
const isKind = (v: unknown): v is Kind => KINDS.includes(v as Kind)
const yearOf = (v: unknown) => {
  const n = typeof v === 'string' && /^\d{4}$/.test(v) ? Number(v) : v
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1900 || n > 2999) throw invalid('年度の形が違います')
  return n
}
const kindOf = (v: unknown) => {
  if (!isKind(v)) throw invalid('資料の種類の形が違います')
  return v
}

function listQueryOf(v: unknown): ListQuery {
  const q = (v ?? {}) as Record<string, unknown>
  if (typeof q !== 'object') throw invalid('自治体コードの形が違います')
  const code = codeOf(q.code)
  if (!FILTERS.includes(q.filter as ListQuery['filter'])) throw invalid('filter の形が違います')
  if (q.prevKind !== undefined && !isKind(q.prevKind)) throw invalid('prevKind の形が違います')
  if (q.subjects !== undefined && !(Array.isArray(q.subjects) && q.subjects.length <= 100 && q.subjects.every((s) => typeof s === 'string' && ID.test(s)))) throw invalid('科目の ID の形が違います')
  if (q.cofog !== undefined && !isCofogList(q.cofog)) throw invalid('COFOG のコードの形が違います')
  if (q.q !== undefined && !(typeof q.q === 'string' && q.q.length <= MAX_TEXT)) throw invalid('探す語の形が違います')
  return {
    code,
    year: yearOf(q.year),
    kind: kindOf(q.kind),
    filter: q.filter as ListQuery['filter'],
    ...(q.prevKind !== undefined ? { prevKind: q.prevKind as Kind } : {}),
    ...(q.subjects !== undefined ? { subjects: q.subjects as string[] } : {}),
    ...(q.cofog !== undefined ? { cofog: q.cofog as string[] } : {}),
    ...(q.q !== undefined ? { q: q.q as string } : {}),
  }
}

async function respond(env: Env, request: Request, run: () => Promise<unknown>): Promise<Response> {
  try {
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    return json(await run())
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    if (e instanceof FudokiApiError && e.status < 500) return errorResponse(new HttpError(e.status, e.code, e.message))
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}

export function projectListResponse(env: Env, request: Request): Promise<Response> {
  return respond(env, request, async () => {
    const body = (await readJson(request, MAX_BODY_BYTES)) as Record<string, unknown> | null
    const token = body?.token
    if (token !== undefined && !(typeof token === 'string' && token.length <= MAX_TEXT)) throw invalid('token の形が違います')
    return readListPage(apiCall(env), listQueryOf(body?.query), token)
  })
}

export function projectOfIdResponse(env: Env, request: Request): Promise<Response> {
  return respond(env, request, async () => {
    const p = new URL(request.url).searchParams
    const project = p.get('project') ?? ''
    if (!ID.test(project)) throw invalid('事業の ID の形が違います')
    return readProjectOfId(apiCall(env), codeOf(p.get('code')), project, yearOf(p.get('year')), kindOf(p.get('kind')))
  })
}

export function projectResponse(env: Env, request: Request, id: string): Promise<Response> {
  return respond(env, request, async () => {
    if (!ID.test(id)) throw invalid('事業の ID の形が違います')
    const p = new URL(request.url).searchParams
    const year = p.get('year')
    return readProjectFull(apiCall(env), codeOf(p.get('code')), id, year === null ? undefined : { year: yearOf(year), kind: kindOf(p.get('kind')) })
  })
}
