// 議会の頁のデータ。頁の loader が論点の一覧と傾向を読み、詳細のパネルはブラウザが /api/assembly-topics/:id から読む（ADR 0044、ブラウザは api.fudoki.dev を呼ばない）
import type { WebOpOutput } from './fudoki-api'
import { apiCall, FudokiApiError } from './fudoki-api'
import type { Env, RateLimiter } from './env'
import { clientIp, errorResponse, HttpError, json, rateLimit } from './http'
import { VIEW_RATE_LIMIT } from './limits'

export type AssemblyTopic = WebOpOutput<'list_assembly_topics'>['topics'][number]
export type AssemblyTopicDetail = WebOpOutput<'get_assembly_topic'>
export type AssemblyTrend = WebOpOutput<'get_assembly_trend'>

const TOPIC_ID = /^\d{6}:t\d{3,}$/

/** 論点の一覧（全部）と傾向。会議録の無いまちは論点が空で傾向は null */
export async function loadAssembly(env: Env, code: string): Promise<{ topics: AssemblyTopic[]; trend: AssemblyTrend | null }> {
  const call = apiCall(env)
  // 論点は区間の数に合わせて束ねるので1議会で数百を超えない。分野の絞り込みと傾向からの参照に全部が要るので、頁を送って全部読む
  const all = async () => {
    const topics: AssemblyTopic[] = []
    let page_token: string | undefined
    do {
      const page = await call('list_assembly_topics', { jurisdiction_code: code, page_size: 200, ...(page_token ? { page_token } : {}) })
      topics.push(...page.topics)
      page_token = page.next_page_token ?? undefined
    } while (page_token)
    return { topics }
  }
  const [list, trend] = await Promise.all([
    all(),
    call('get_assembly_trend', { jurisdiction_code: code }).catch((e) => {
      if (e instanceof FudokiApiError && e.status === 404) return null
      throw e
    }),
  ])
  return { topics: list.topics, trend }
}

/** GET /api/assembly-topics/:id: 論点の詳細（議会での流れ） */
export async function assemblyTopicResponse(env: Env, request: Request, id: string): Promise<Response> {
  try {
    await rateLimit(env.VIEW_RATE_LIMIT as RateLimiter | undefined, clientIp(request), VIEW_RATE_LIMIT.period)
    if (!TOPIC_ID.test(id)) throw new HttpError(400, 'INVALID_ARGUMENT', '論点の ID の形が違います')
    return json(await apiCall(env)('get_assembly_topic', { topic_id: id }))
  } catch (e) {
    if (e instanceof HttpError) return errorResponse(e)
    if (e instanceof FudokiApiError && e.status < 500) return errorResponse(new HttpError(e.status, e.code, e.message))
    return errorResponse(new HttpError(502, 'UNAVAILABLE', '風土記の API に繋がりませんでした'))
  }
}
