// 議会の頁のデータ。頁の loader が論点の一覧と傾向を読み、詳細のパネルはブラウザが /api/assembly-topics/:id から読む。
// 論点は web の D1、流れの発言は api の会議録の口から読む（server/assembly/topics.ts、ADR 0059）。ブラウザは api.fudoki.dev を呼ばない（ADR 0044）
import type { Fields, Topic, TopicDetail, Trend } from './assembly/domain'
import { getFields, getTopic, getTrend, listTopics, TOPIC_ID } from './assembly/topics'
import { apiCall, FudokiApiError } from './fudoki-api'
import type { Env, RateLimiter } from './env'
import { clientIp, errorResponse, HttpError, json, rateLimit } from './http'
import { VIEW_RATE_LIMIT } from './limits'

export type AssemblyTopic = Topic
export type AssemblyTopicDetail = TopicDetail
export type AssemblyTrend = Trend
export type AssemblyFields = Fields

/** 論点の一覧（全部）と傾向と分野の要約。会議録の無いまち・D1 の無い手元は論点が空で傾向・分野の要約は null */
export async function loadAssembly(env: Env, code: string): Promise<{ topics: AssemblyTopic[]; trend: AssemblyTrend | null; fields: AssemblyFields | null }> {
  if (!env.DB) return { topics: [], trend: null, fields: null }
  const [topics, trend] = await Promise.all([listTopics(env.DB, code), getTrend(env.DB, code)])
  return { topics, trend, fields: topics.length ? getFields(code) : null }
}

/** GET /api/assembly-topics/:id: 論点の詳細（議会での流れ） */
export async function assemblyTopicResponse(env: Env, request: Request, id: string): Promise<Response> {
  try {
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    if (!TOPIC_ID.test(id)) throw new HttpError(400, 'INVALID_ARGUMENT', '論点の ID の形が違います')
    const topic = env.DB ? await getTopic({ db: env.DB, call: apiCall(env) }, id) : null
    if (!topic) throw new HttpError(404, 'NOT_FOUND', `論点が見つからないか、直近3年度と今年度に話されていません: ${id}`)
    return json(topic)
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    if (e instanceof FudokiApiError && e.status < 500) return errorResponse(new HttpError(e.status, e.code, e.message))
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '議会の論点を読めませんでした'))
  }
}
