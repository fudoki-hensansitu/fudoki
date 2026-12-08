import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { McpServer, createMcpHandler, preloadSchemas } from '@modelcontextprotocol/server'
import { HTTPException } from 'hono/http-exception'
import { cors } from 'hono/cors'
import { routePath } from 'hono/route'
import type { Context } from 'hono'
import { clientName, sendApiCall } from './api-analytics'
import { callerKey, exceededBody, freeTierHeaders, freeTierOf, jstDay, type Take } from './free-tier'
import iconSvg from './favicon.svg?raw'
import { apiRoutes } from './rpc'
import type { Env } from './env'
import { ApiError, errorBody, invalid } from './shared/domain'
import { MAX_BODY_BYTES, validationHook, type AppEnv } from './shared/http'
import { serving } from './shared/repository/serving'
import type { Ctx, Tool } from './shared/usecase'
import { SUGGESTIONS_META_KEY } from '../../../packages/fiscal/suggestions'
import { jurisdictionNames, suggestionsFor } from './suggestions'
import { tools } from './tools'

export { tools }


const MCP_ICON_SRC = `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(iconSvg)))}`

const JSON_CONTENT_TYPE = /^application\/json\s*(;.*)?$/i

const OPENAI_APPS_CHALLENGE = 'gq6l8WC6A0uBMUBkqmsmJJ-DoER65Cu5g5m4XY724hI'

/** body を実際に読んだバイト数で数える（Content-Length は信用しない）。上限を超えたら読むのをやめる。 */
async function readLimitedText(req: Request): Promise<string> {
  const tooLarge = () => new ApiError(413, 'PAYLOAD_TOO_LARGE', `リクエストの body は ${MAX_BODY_BYTES} バイトまでです`)
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) throw tooLarge() // 早く断るだけで、検査は読んだ量で行う
  const chunks: Uint8Array[] = []
  let total = 0
  if (req.body) {
    // ストリームの終わりか上限の超過で必ず終わる
    for await (const chunk of req.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength
      if (total > MAX_BODY_BYTES) throw tooLarge()
      chunks.push(chunk)
    }
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.byteLength
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw invalid('body は UTF-8 の JSON にしてください')
  }
}

/** JSON を読む。どの階層でも `__proto__` のキーがあれば 400。 */
export function parseJsonBody(text: string): unknown {
  try {
    return JSON.parse(text, (key, value) => {
      if (key === '__proto__') throw invalid('__proto__ のキーは使えません')
      return value
    })
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw invalid('body が JSON ではありません')
  }
}

const HTTP_CODES: Record<number, string> = {
  400: 'INVALID_ARGUMENT',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null })

/** `/openapi.json` と apps/docs の API リファレンスが同じ文書を使う */
export const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: 'fudoki API プラットフォーム', version: '1.0.0', description: '自治体の歳出の予算・決算を、事業の単位まで収録範囲と出典つきで検索する。' },
  servers: [{ url: 'https://api.fudoki.dev' }],
}

// SDK の schema 群は初回の要求で遅延構築される（冷えた isolate の初回で CPU 約 40ms）。
// module scope なら起動時の処理で、要求ごとの cpuMs に数えられない。
preloadSchemas()

function mcpServer(ctx: Ctx, apiOrigin: string): McpServer {
  const server = new McpServer(
    {
      name: 'fudoki-api',
      title: '風土記(fudoki)',
      version: '1.0.0',
      icons: [{ src: MCP_ICON_SRC, mimeType: 'image/svg+xml', sizes: ['any'] }],
    },
    // stateless で tool の一覧は変わらず、通知を送る経路も無いので、listChanged は名乗らない
    {
      instructions: '風土記 is a record of what Japanese municipalities decide and do, kept in the same shape nationwide. It provides read-only search of Japanese municipal expenditure budgets and settlements, project evaluation sheets, projects followed across years and municipal council minutes. Use it for questions about municipal spending, project evaluations, how a project changed over the years or what was said in a council meeting.',
      capabilities: { tools: { listChanged: false } },
    }
  )
  const toolResult = async (op: Tool, args: Record<string, unknown>) => {
    try {
      const out = await op.run(ctx, args)
      // structuredContent が正本。text は structuredContent を読めない client のための同じ内容の写し（MCP の SHOULD）
      let meta: Record<string, unknown> = { apiOrigin }
      // 次の質問の候補を出す tool は、候補の文に使う自治体名も _meta に載せる
      if (op.suggests) {
        const names = await jurisdictionNames(ctx, out)
        const suggestions = suggestionsFor(op.name, out, names)
        meta = { apiOrigin, jurisdictionNames: names, ...(suggestions.length > 0 ? { [SUGGESTIONS_META_KEY]: suggestions } : {}) }
      }
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown>, _meta: meta }
    } catch (e) {
      // 想定外の例外の詳細（SQL のエラーなど）は返さず、ログにだけ出す
      if (!(e instanceof ApiError)) console.error(e)
      const body = e instanceof ApiError ? errorBody(e.code, e.message) : errorBody('INTERNAL', '内部エラー')
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(body) }] }
    }
  }
  // どの tool も利用者の状態を変えない
  // title は最上位と annotations の両方に書く（annotations.title は旧仕様の置き場所で、Claude の提出画面はこちらを見る）
  const annotations = (title: string) => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })
  for (const op of tools) {
    server.registerTool(
      op.name,
      {
        title: op.title,
        description: op.description,
        inputSchema: op.input,
        outputSchema: op.output,
        annotations: annotations(op.title),
      },
      (args: Record<string, unknown>) => toolResult(op, args)
    )
  }
  return server
}

/** MCP の要求に答える（公開の /mcp）。body は検査・parse 済みの値 */
export async function mcpResponse(ctx: Ctx, raw: Request, body: unknown, apiOrigin: string): Promise<Response> {
  const json = (value: unknown, status: number) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  // JSON-RPC の batch は1回の HTTP で検索を何十件も実行できるので、単一の要求だけを受ける。
  if (Array.isArray(body)) return json(jsonRpcError(-32600, 'JSON-RPC の batch は受け付けません。要求を1つずつ送ってください'), 400)
  // subscriptions/listen は SSE を開いたままにする長い接続で、Workers では持てない（通知を流す元も無い）。
  if ((body as { method?: unknown } | null)?.method === 'subscriptions/listen')
    return json({ ...jsonRpcError(-32601, 'subscriptions/listen は受け付けません'), id: (body as { id?: unknown }).id ?? null }, 400)
  // Workers はリクエストをまたいで状態を持てないので、リクエストごとに handler を作る。
  // 2026-07-28 の規格（initialize なし・Mcp-Session-Id なし）を話し、2025 年代の client も legacy: 'stateless' で1要求ずつ捌く。
  const handler = createMcpHandler(() => mcpServer(ctx, apiOrigin), {
    legacy: 'stateless',
    // 'json' だと要求ごとに「通知が落ちる」警告が console に出る。tool は途中の通知を出さないので auto でも JSON 1つで返る
    responseMode: 'auto',
    maxRequestBodySize: MAX_BODY_BYTES,
    // 内部エラーの詳細は応答に出さず、ログにだけ残す
    onerror: (e) => console.error(e),
  })
  return handler.fetch(raw, { parsedBody: body })
}

/** 応答を返したあとも続ける仕事。実行 context が無い環境（試験）では待たずに流す */
function waitUntil(c: Context, promise: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(promise)
  } catch {
    promise.catch(() => {})
  }
}

/** root の Hono の型。集約の routes（shared/http の AppEnv）に、Worker の binding を足す */
type RootEnv = AppEnv & { Bindings: Env }

export function createApp() {
  const app = new OpenAPIHono<RootEnv>({ defaultHook: validationHook as never })

  // すべての応答（成功・エラー）をキャッシュさせない
  app.use('*', async (c, next) => {
    await next()
    c.res.headers.set('Cache-Control', 'no-store')
    // 検索 engine に載せない（robots.txt で止めても外部リンク経由で載りうるので、応答側でも示す）
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  })

  // kill switch より前に置き、停止中も crawler に拒否を返す。
  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))

  // REST はブラウザからも直接読める（風土記の web は使わず、内部の RPC で読む）。資格情報は送らせない。
  // kill switch より前に置き、preflight（OPTIONS）は D1 を読まずに返す。
  app.use('/v1/*', cors({ origin: '*', allowMethods: ['GET', 'POST'], allowHeaders: ['Content-Type'], exposeHeaders: ['RateLimit', 'RateLimit-Policy', 'Retry-After'], maxAge: 86400 }))

  // kill switch: 運用の設定の serving が 'on' 以外なら 503（shared/repository/serving.ts）。読めないときも止める。
  app.use('*', async (c, next) => {
    // /health は D1 を読まない（叩かれても課金が増えず、kill switch が off でも Worker の生死を返す）
    if (c.req.path === '/health') return next()
    const on = await serving(c.env.DB)
    if (!on) {
      return c.json(errorBody('UNAVAILABLE', '提供を停止しています'), 503, { 'Cache-Control': 'no-store' })
    }
    c.set('ctx', { db: c.env.DB })
    await next()
  })

  // POST の body は、Content-Type・実際のバイト数・UTF-8・`__proto__` を検査してから使う。
  app.use('*', async (c, next) => {
    if (c.req.method !== 'POST' || c.req.path === '/health') return next()
    const isMcp = new URL(c.req.url).pathname === '/mcp'
    try {
      if (!JSON_CONTENT_TYPE.test(c.req.header('content-type') ?? ''))
        throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type は application/json にしてください')
      const text = await readLimitedText(c.req.raw)
      c.set('json', parseJsonBody(text))
      // zod-openapi の validator と MCP の transport が同じ text を読む
      ;(c.req.bodyCache as Record<string, unknown>).text = Promise.resolve(text)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      if (!isMcp) throw e
      return c.json(jsonRpcError(e.status === 400 ? -32700 : -32600, e.message), e.status)
    }
    return next()
  })

  // 無料枠と需要の記録（free-tier.ts・api-analytics.ts）。REST（/v1/*）と MCP を対象にし、枠で数えるのは REST の呼び出しと MCP の tools/call。
  // body の検査のあとに置き、MCP は parse 済みの body から method と tool の名前を読む。
  app.use('*', async (c, next) => {
    const path = c.req.path
    const isMcp = path === '/mcp' && c.req.method === 'POST'
    if (!isMcp && !path.startsWith('/v1/')) return next()
    const body = isMcp ? (c.get('json') as { method?: unknown; params?: { name?: unknown }; id?: unknown } | null) : null
    const method = typeof body?.method === 'string' ? body.method : null
    const counted = !isMcp || method === 'tools/call'
    const now = Date.now()
    const caller = callerKey(c.req.header('CF-Connecting-IP') ?? '')
    let take: Take | undefined
    if (counted) {
      try {
        take = await freeTierOf(c.env.FREE_TIER)?.take(caller)
      } catch (e) {
        console.error(e) // 数えられないときは通す
      }
    }
    if (take && !take.ok) {
      const limited = exceededBody(take, now)
      // MCP は tool の結果（isError）で返す。HTTP の 429 だと client が本文を AI に渡さないことがある
      c.res = isMcp
        ? c.json({ jsonrpc: '2.0', id: body?.id ?? null, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(limited) }] } }, 200)
        : c.json(limited, 429)
    } else {
      await next()
    }
    if (take) for (const [name, value] of Object.entries(freeTierHeaders(take, now))) c.res.headers.set(name, value)
    const route = isMcp ? null : routePath(c, -1)
    const endpoint = isMcp
      ? method === 'tools/call' && typeof body?.params?.name === 'string' ? body.params.name : (method ?? 'invalid')
      : route && route !== '*' && route !== '/*' ? route : 'unmatched'
    const country = (c.req.raw as { cf?: { country?: unknown } }).cf?.country
    waitUntil(
      c,
      sendApiCall(
        {
          surface: isMcp ? 'mcp' : 'rest',
          endpoint,
          status: c.res.status,
          client: clientName(body, c.req.header('User-Agent') ?? ''),
          exceeded: take?.ok === false,
          country: typeof country === 'string' ? country : undefined,
          caller,
          day: jstDay(now).day,
        },
        c.env.GA_API_SECRET
      )
    )
  })

  app.get('/', (c) => {
    const origin = new URL(c.req.url).origin
    return c.json({
      name: 'fudoki API プラットフォーム',
      rest: `${origin}/v1/expenditures/subjects:search`,
      jurisdictions: `${origin}/v1/jurisdictions`,
      openapi: `${origin}/openapi.json`,
      health: `${origin}/health`,
      mcp: `${origin}/mcp`,
    })
  })

  // OpenAI の plugin 提出で、MCP のドメインを所有していることを示す token。公開して構わない値。
  app.get('/.well-known/openai-apps-challenge', (c) => c.text(OPENAI_APPS_CHALLENGE))

  app.openapi(
    createRoute({
      method: 'get',
      path: '/health',
      operationId: 'health',
      // 運用の監視用。API リファレンスと /openapi.json には載せない
      hide: true,
      summary: '死活確認',
      description: 'Worker が応答できるかだけを返す。D1 は読まず、kill switch の状態に依らず 200 を返す。',
      responses: { 200: { description: '稼働中', content: { 'application/json': { schema: z.object({ status: z.literal('ok') }) } } } },
    }),
    (c) => c.json({ status: 'ok' as const }, 200)
  )
  app.all('/health', (c) => c.json(errorBody('METHOD_NOT_ALLOWED', 'GET だけを受け付けます'), 405, { Allow: 'GET' }))

  // 集約ごとの route（rpc.ts）
  app.route('/', apiRoutes)

  app.doc31('/openapi.json', OPENAPI_CONFIG)

  // Workers はリクエストをまたいで状態を持てないので、リクエストごとに handler を作る。
  // 2026-07-28 の規格（initialize なし・Mcp-Session-Id なし）を話し、2025 年代の client も legacy: 'stateless' で1要求ずつ捌く。
  app.all('/mcp', async (c) => {
    if (c.req.method !== 'POST')
      return c.json(errorBody('INVALID_ARGUMENT', 'MCP は POST だけを受け付けます'), 405, { Allow: 'POST' })
    // body は上の middleware で検査済み。handler には parse 済みの値を渡し、二重に読ませない
    return mcpResponse(c.get('ctx'), c.req.raw, c.get('json'), new URL(c.req.url).origin)
  })

  app.notFound((c) => c.json(errorBody('NOT_FOUND', '存在しないパスです'), 404))

  app.onError((e, c) => {
    if (e instanceof ApiError) {
      return c.json(errorBody(e.code, e.message), e.status)
    }
    if (e instanceof HTTPException) {
      // 415・406 などは 500 にしない。MCP の transport は JSON-RPC の形の応答を持っている
      if (e.res) return e.getResponse()
      return c.json(errorBody(HTTP_CODES[e.status] ?? 'INVALID_ARGUMENT', e.message), e.status)
    }
    console.error(e)
    return c.json(errorBody('INTERNAL', '内部エラー'), 500)
  })
  return app
}
