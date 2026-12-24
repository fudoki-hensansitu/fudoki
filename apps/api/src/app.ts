import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { McpServer, createMcpHandler, preloadSchemas } from '@modelcontextprotocol/server'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import type { Context } from 'hono'
import { clientName, sendApiCall, type ApiCall } from './api-analytics'
import { invalidKey, requireApiKey } from './auth'
import { exceededBody, freeTierHeaders, freeTierOf, jstDay, retryAfter, type Quota, type Take } from './free-tier'
import iconSvg from './favicon.svg?raw'
import { apiRoutes } from './rest'
import type { Env } from './env'
import { ApiError, errorBody, invalid, type ErrorReason } from './shared/domain'
import { callerKey, MAX_BODY_BYTES, validationHook, withExclusiveUnions, withNamedEnums, type AppEnv } from './shared/http'
import { unavailableReason } from './shared/repository/serving'
import type { Ctx, Tool } from './shared/usecase'
import { tools } from './tools'
import { countCall, refundCall } from './usage'

export { tools }

const MCP_ICON_SRC = `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(iconSvg)))}`

const JSON_CONTENT_TYPE = /^application\/json\s*(;.*)?$/i

const OPENAI_APPS_CHALLENGE = 'gq6l8WC6A0uBMUBkqmsmJJ-DoER65Cu5g5m4XY724hI'

async function readLimitedText(req: Request): Promise<string> {
  const tooLarge = () => new ApiError('PAYLOAD_TOO_LARGE', `リクエストの body は ${MAX_BODY_BYTES} バイトまでです`, { metadata: { max_bytes: String(MAX_BODY_BYTES) } })
  if (Number(req.headers.get('content-length')) > MAX_BODY_BYTES) throw tooLarge()
  const chunks: Uint8Array[] = []
  let total = 0
  if (req.body) {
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

export function parseJsonRejectingProto(text: string): unknown {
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

const HTTP_REASONS: Record<number, ErrorReason> = {
  400: 'INVALID_INPUT',
  404: 'ROUTE_NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null })

export const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: '風土記', version: '1.0.0', description: '自治体ごとに形の違うデータを集めて整理し、AI から参照しやすい形で配る風土記の API。予算・決算・事業評価・議会を、出典つきで検索できます。' },
  servers: [{ url: 'https://api.fudoki.dev' }],
  security: [{ apiKey: [] }],
}

export const openApiDocument = (app: Pick<OpenAPIHono, 'getOpenAPI31Document'>) => withExclusiveUnions(withNamedEnums(app.getOpenAPI31Document(OPENAPI_CONFIG)))

preloadSchemas()

type ToolResultListener = (isError: boolean) => void

function mcpServer(ctx: Ctx, onToolResult?: ToolResultListener): McpServer {
  const server = new McpServer(
    {
      name: 'fudoki-api',
      title: '風土記(fudoki)',
      version: '1.0.0',
      icons: [{ src: MCP_ICON_SRC, mimeType: 'image/svg+xml', sizes: ['any'] }],
    },
    {
      instructions: '風土記 collects and organizes the data that each Japanese municipality publishes in its own format, and distributes it in a form that is easy for AI to reference. It provides read-only search of Japanese municipal expenditure budgets and settlements, project evaluation sheets, projects followed across years and municipal council minutes. Use it for questions about municipal spending, project evaluations, how a project changed over the years or what was said in a council meeting.',
      capabilities: { tools: { listChanged: false } },
    }
  )
  const toolResult = async (op: Tool, args: Record<string, unknown>) => {
    try {
      const out = await op.run(ctx, args)
      onToolResult?.(false)
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown> }
    } catch (e) {
      onToolResult?.(true)
      if (!(e instanceof ApiError)) console.error(e)
      const body = e instanceof ApiError ? errorBody(e.reason, e.message, e.extras) : errorBody('INTERNAL_ERROR', '内部エラー')
      return { isError: true, content: [{ type: 'text' as const, text: JSON.stringify(body) }] }
    }
  }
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

export async function mcpResponse(ctx: Ctx, raw: Request, body: unknown, onToolResult?: ToolResultListener): Promise<Response> {
  const json = (value: unknown, status: number) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  if (Array.isArray(body)) return json(jsonRpcError(-32600, 'JSON-RPC の batch は受け付けません。要求を1つずつ送ってください'), 400)
  if ((body as { method?: unknown } | null)?.method === 'subscriptions/listen')
    return json({ ...jsonRpcError(-32601, 'subscriptions/listen は受け付けません'), id: (body as { id?: unknown }).id ?? null }, 400)
  const handler = createMcpHandler(() => mcpServer(ctx, onToolResult), {
    legacy: 'stateless',
    responseMode: 'auto',
    maxRequestBodySize: MAX_BODY_BYTES,
    onerror: (e) => console.error(e),
  })
  return handler.fetch(raw, { parsedBody: body })
}

function waitUntil(c: Context, promise: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(promise)
  } catch {
    promise.catch(() => {})
  }
}

function setHeaders(c: Context, headers: Record<string, string>) {
  for (const [name, value] of Object.entries(headers)) c.res.headers.set(name, value)
}

type RootEnv = AppEnv & { Bindings: Env; Variables: { apiKey: string; onToolResult?: ToolResultListener } }

function recordCall(c: Context<RootEnv>, now: number, call: Pick<ApiCall, 'surface' | 'endpoint' | 'client' | 'exceeded' | 'caller'>) {
  const country = (c.req.raw as { cf?: { country?: unknown } }).cf?.country
  waitUntil(
    c,
    sendApiCall(
      { ...call, status: c.res.status, country: typeof country === 'string' ? country : undefined, day: jstDay(now).day },
      { apiSecret: c.env.GA_API_SECRET, callerKey: c.env.API_CALLER_KEY }
    )
  )
}

export function createApp() {
  const app = new OpenAPIHono<RootEnv>({ defaultHook: validationHook as never })

  app.use('*', async (c, next) => {
    await next()
    c.res.headers.set('Cache-Control', 'no-store')
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  })

  app.openAPIRegistry.registerComponent('securitySchemes', 'apiKey', {
    type: 'http',
    scheme: 'bearer',
    description: 'platform.fudoki.dev で発行した API キーを Authorization: Bearer <API キー> で送る。query に付けた要求は 400',
  })

  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))

  app.use('/v1/*', requireApiKey)

  app.use('*', async (c, next) => {
    if (c.req.path === '/health') return next()
    const reason = await unavailableReason(c.env.DB)
    if (reason) return c.json(errorBody('SERVICE_SUSPENDED', reason), 503, { 'Cache-Control': 'no-store' })
    c.set('ctx', { db: c.env.DB, assembly: c.env.ASSEMBLY_DB })
    await next()
  })

  app.use('*', async (c, next) => {
    if (c.req.method !== 'POST' || c.req.path === '/health') return next()
    const isMcp = new URL(c.req.url).pathname === '/mcp'
    try {
      if (!JSON_CONTENT_TYPE.test(c.req.header('content-type') ?? ''))
        throw new ApiError('UNSUPPORTED_MEDIA_TYPE', 'Content-Type は application/json にしてください')
      const text = await readLimitedText(c.req.raw)
      c.set('json', parseJsonRejectingProto(text))
      ;(c.req.bodyCache as Record<string, unknown>).text = Promise.resolve(text)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      if (!isMcp) throw e
      return c.json(jsonRpcError(e.code === 400 ? -32700 : -32600, e.message), e.code)
    }
    return next()
  })

  app.use('/v1/*', async (c, next) => {
    const now = Date.now()
    const counted = await countCall(c.env.PLATFORM, c.get('apiKey'))
    if (counted.code === 'UNAUTHENTICATED') return invalidKey(c)
    if (counted.code === 'UNAVAILABLE')
      return c.json(errorBody('API_KEY_UNVERIFIABLE', 'API キーと無料枠を確かめられませんでした。時間をおいて試してください', { retrySeconds: 30 }), 503, { 'Retry-After': '30' })
    const quota: Quota = { window: 'month', limit: counted.quota.limit, used: counted.quota.used, resetAt: counted.quota.resetTime }
    if (counted.code === 'RESOURCE_EXHAUSTED') {
      c.res = c.json(exceededBody(quota, now), 429, retryAfter(quota, now))
    } else {
      await next()
      if (!c.res.ok) {
        quota.used -= 1
        waitUntil(c, refundCall(c.env.PLATFORM, counted.call))
      }
    }
    setHeaders(c, freeTierHeaders(quota, now))
    const route = routePath(c, -1)
    recordCall(c, now, {
      surface: 'rest',
      endpoint: route && !route.endsWith('*') ? route : 'unmatched',
      client: clientName(null, c.req.header('User-Agent') ?? ''),
      exceeded: counted.code === 'RESOURCE_EXHAUSTED',
      caller: counted.code === 'OK' ? counted.call.organizationId : counted.organizationId,
    })
  })

  app.post('/mcp', async (c, next) => {
    const body = c.get('json') as { method?: unknown; params?: { name?: unknown }; id?: unknown } | null
    const method = typeof body?.method === 'string' ? body.method : null
    const counted = method === 'tools/call'
    const now = Date.now()
    const ip = callerKey(c.req.header('CF-Connecting-IP') ?? '')
    const tier = counted ? freeTierOf(c.env.FREE_TIER) : undefined
    let take: Take | undefined
    try {
      take = await tier?.reserve(ip)
    } catch (e) {
      console.error(e)
    }
    const quota: Quota | undefined = take && { window: 'day', limit: take.limit, used: take.ok ? take.used + 1 : take.used, resetAt: take.resetAt }
    if (quota && !take?.ok) {
      const text = JSON.stringify(exceededBody(quota, now))
      c.res = c.json({ jsonrpc: '2.0', id: body?.id ?? null, result: { resultType: 'complete', isError: true, content: [{ type: 'text', text }] } }, 200, retryAfter(quota, now))
    } else {
      let billed = false
      if (tier)
        c.set('onToolResult', (isError) => {
          if (isError) return
          billed = true
          waitUntil(c, tier.commit(ip, take?.hold).catch((e) => console.error(e)))
        })
      await next()
      if (tier && take?.hold && !billed) waitUntil(c, tier.release(ip, take.hold).catch((e) => console.error(e)))
    }
    if (quota) setHeaders(c, freeTierHeaders(quota, now))
    recordCall(c, now, {
      surface: 'mcp',
      endpoint: counted && typeof body?.params?.name === 'string' ? body.params.name : (method ?? 'invalid'),
      client: clientName(body, c.req.header('User-Agent') ?? ''),
      exceeded: take?.ok === false,
      caller: ip,
    })
  })

  app.get('/', (c) => {
    const origin = new URL(c.req.url).origin
    return c.json({
      name: '風土記',
      rest: `${origin}/v1/jurisdictions/-/expenditures/-/subjects:search`,
      jurisdictions: `${origin}/v1/jurisdictions`,
      openapi: `${origin}/openapi.json`,
      health: `${origin}/health`,
      mcp: `${origin}/mcp`,
    })
  })

  app.get('/.well-known/openai-apps-challenge', (c) => c.text(OPENAI_APPS_CHALLENGE))

  app.openapi(
    createRoute({
      method: 'get',
      path: '/health',
      operationId: 'health',
      hide: true,
      summary: '死活確認',
      description: 'Worker が応答できるかだけを返す。D1 は読まず、kill switch の状態に依らず 200 を返す。',
      responses: { 200: { description: '稼働中', content: { 'application/json': { schema: z.object({ status: z.literal('ok') }) } } } },
    }),
    (c) => c.json({ status: 'ok' as const }, 200)
  )
  app.all('/health', (c) => c.json(errorBody('METHOD_NOT_ALLOWED', 'GET だけを受け付けます'), 405, { Allow: 'GET' }))

  app.route('/', apiRoutes)

  let openApiJson: string | undefined
  app.get('/openapi.json', (c) => c.body((openApiJson ??= JSON.stringify(openApiDocument(app))), 200, { 'Content-Type': 'application/json' }))

  app.all('/mcp', async (c) => {
    if (c.req.method !== 'POST')
      return c.json(errorBody('METHOD_NOT_ALLOWED', 'MCP は POST だけを受け付けます'), 405, { Allow: 'POST' })
    return mcpResponse(c.get('ctx'), c.req.raw, c.get('json'), c.get('onToolResult'))
  })

  app.notFound((c) => c.json(errorBody('ROUTE_NOT_FOUND', '存在しないパスです'), 404))

  app.onError((e, c) => {
    if (e instanceof ApiError) {
      return c.json(errorBody(e.reason, e.message, e.extras), e.code)
    }
    if (e instanceof HTTPException) {
      if (e.res) return e.getResponse()
      return c.json(errorBody(HTTP_REASONS[e.status] ?? 'INVALID_INPUT', e.message), e.status)
    }
    console.error(e)
    return c.json(errorBody('INTERNAL_ERROR', '内部エラー'), 500)
  })
  return app
}
