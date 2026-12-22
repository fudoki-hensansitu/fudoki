import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi'
import { McpServer, createMcpHandler, preloadSchemas } from '@modelcontextprotocol/server'
import { HTTPException } from 'hono/http-exception'
import { routePath } from 'hono/route'
import type { Context } from 'hono'
import { clientName, sendApiCall } from './api-analytics'
import { apiKeyAuth, workerAuthDeps, type ApiUser, type AuthDeps } from './auth'
import { exceededBody, freeTierHeaders, freeTierOf, jstDay, type Caller, type Take } from './free-tier'
import iconSvg from './favicon.svg?raw'
import { apiRoutes } from './rpc'
import type { Env } from './env'
import { ApiError, errorBody, invalid, type ErrorCode } from './shared/domain'
import { callerKey, MAX_BODY_BYTES, validationHook, withExclusiveUnions, withNamedEnums, type AppEnv } from './shared/http'
import { isServing } from './shared/repository/serving'
import type { Ctx, Tool } from './shared/usecase'
import { SUGGESTIONS_META_KEY } from '../../../packages/fiscal/suggestions'
import { jurisdictionNamesOf, scopesFor, suggestionsFor } from './suggestions'
import { tools } from './tools'

export { tools }

const MCP_ICON_SRC = `data:image/svg+xml;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(iconSvg)))}`

const JSON_CONTENT_TYPE = /^application\/json\s*(;.*)?$/i

const OPENAI_APPS_CHALLENGE = 'gq6l8WC6A0uBMUBkqmsmJJ-DoER65Cu5g5m4XY724hI'

async function readLimitedText(req: Request): Promise<string> {
  const tooLarge = () => new ApiError(413, 'PAYLOAD_TOO_LARGE', `リクエストの body は ${MAX_BODY_BYTES} バイトまでです`)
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

const HTTP_CODES: Record<number, ErrorCode> = {
  400: 'INVALID_ARGUMENT',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  406: 'NOT_ACCEPTABLE',
  413: 'PAYLOAD_TOO_LARGE',
  415: 'UNSUPPORTED_MEDIA_TYPE',
}

const jsonRpcError = (code: number, message: string) => ({ jsonrpc: '2.0', error: { code, message }, id: null })

export const OPENAPI_CONFIG = {
  openapi: '3.1.0',
  info: { title: '風土記', version: '1.0.0', description: '自治体の歳出の予算・決算を、事業の単位まで収録範囲と出典つきで検索する。' },
  servers: [{ url: 'https://api.fudoki.dev' }],
  security: [{ apiKey: [] }],
}

export const openApiDocument = (app: Pick<OpenAPIHono, 'getOpenAPI31Document'>) => withExclusiveUnions(withNamedEnums(app.getOpenAPI31Document(OPENAPI_CONFIG)))

preloadSchemas()

type ToolResultListener = (isError: boolean) => void

function mcpServer(ctx: Ctx, apiOrigin: string, onToolResult?: ToolResultListener): McpServer {
  const server = new McpServer(
    {
      name: 'fudoki-api',
      title: '風土記(fudoki)',
      version: '1.0.0',
      icons: [{ src: MCP_ICON_SRC, mimeType: 'image/svg+xml', sizes: ['any'] }],
    },
    {
      instructions: '風土記 is a record of what Japanese municipalities decide and do, kept in the same shape nationwide. It provides read-only search of Japanese municipal expenditure budgets and settlements, project evaluation sheets, projects followed across years and municipal council minutes. Use it for questions about municipal spending, project evaluations, how a project changed over the years or what was said in a council meeting.',
      capabilities: { tools: { listChanged: false } },
    }
  )
  const toolResult = async (op: Tool, args: Record<string, unknown>) => {
    try {
      const out = await op.run(ctx, args)
      let meta: Record<string, unknown> = { apiOrigin }
      if (op.suggests) {
        const scopes = await scopesFor(ctx, op.name, out)
        const suggestions = suggestionsFor(op.name, out, scopes)
        meta = { apiOrigin, jurisdictionNames: jurisdictionNamesOf(scopes), ...(suggestions.length > 0 ? { [SUGGESTIONS_META_KEY]: suggestions } : {}) }
      }
      onToolResult?.(false)
      return { content: [{ type: 'text' as const, text: JSON.stringify(out) }], structuredContent: out as Record<string, unknown>, _meta: meta }
    } catch (e) {
      onToolResult?.(true)
      if (!(e instanceof ApiError)) console.error(e)
      const body = e instanceof ApiError ? errorBody(e.code, e.message, e.field) : errorBody('INTERNAL', '内部エラー')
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

export async function mcpResponse(ctx: Ctx, raw: Request, body: unknown, apiOrigin: string, onToolResult?: ToolResultListener): Promise<Response> {
  const json = (value: unknown, status: number) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } })
  if (Array.isArray(body)) return json(jsonRpcError(-32600, 'JSON-RPC の batch は受け付けません。要求を1つずつ送ってください'), 400)
  if ((body as { method?: unknown } | null)?.method === 'subscriptions/listen')
    return json({ ...jsonRpcError(-32601, 'subscriptions/listen は受け付けません'), id: (body as { id?: unknown }).id ?? null }, 400)
  const handler = createMcpHandler(() => mcpServer(ctx, apiOrigin, onToolResult), {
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

type RootEnv = AppEnv & { Bindings: Env; Variables: { user?: ApiUser; onToolResult?: ToolResultListener } }

export function createApp(authDeps: AuthDeps = workerAuthDeps) {
  const app = new OpenAPIHono<RootEnv>({ defaultHook: validationHook as never })

  app.use('*', async (c, next) => {
    await next()
    c.res.headers.set('Cache-Control', 'no-store')
    c.res.headers.set('X-Robots-Tag', 'noindex, nofollow')
  })

  app.openAPIRegistry.registerComponent('securitySchemes', 'apiKey', {
    type: 'http',
    scheme: 'bearer',
    description: 'platform.fudoki.dev で発行した API キー（fudoki:read）を Authorization: Bearer <API キー> で送る。query に付けた要求は 400',
  })

  app.get('/robots.txt', (c) => c.text('User-agent: *\nDisallow: /\n'))

  app.use('/v1/*', apiKeyAuth(authDeps))

  app.use('*', async (c, next) => {
    if (c.req.path === '/health') return next()
    const on = await isServing(c.env.DB)
    if (!on) {
      return c.json(errorBody('UNAVAILABLE', '提供を停止しています'), 503, { 'Cache-Control': 'no-store' })
    }
    c.set('ctx', { db: c.env.DB, assembly: c.env.ASSEMBLY_DB })
    await next()
  })

  app.use('*', async (c, next) => {
    if (c.req.method !== 'POST' || c.req.path === '/health') return next()
    const isMcp = new URL(c.req.url).pathname === '/mcp'
    try {
      if (!JSON_CONTENT_TYPE.test(c.req.header('content-type') ?? ''))
        throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Content-Type は application/json にしてください')
      const text = await readLimitedText(c.req.raw)
      c.set('json', parseJsonRejectingProto(text))
      ;(c.req.bodyCache as Record<string, unknown>).text = Promise.resolve(text)
    } catch (e) {
      if (!(e instanceof ApiError)) throw e
      if (!isMcp) throw e
      return c.json(jsonRpcError(e.status === 400 ? -32700 : -32600, e.message), e.status)
    }
    return next()
  })

  app.use('*', async (c, next) => {
    const path = c.req.path
    const isMcp = path === '/mcp' && c.req.method === 'POST'
    const user = c.get('user')
    if (!isMcp && !(path.startsWith('/v1/') && user)) return next()
    const body = isMcp ? (c.get('json') as { method?: unknown; params?: { name?: unknown }; id?: unknown } | null) : null
    const method = typeof body?.method === 'string' ? body.method : null
    const counted = !isMcp || method === 'tools/call'
    const now = Date.now()
    const caller: Caller = !isMcp && user ? { kind: 'user', userId: user.userId, surface: 'rest' } : { kind: 'ip', key: callerKey(c.req.header('CF-Connecting-IP') ?? '') }
    const tier = counted ? freeTierOf(c.env.FREE_TIER) : undefined
    let take: Take | undefined
    try {
      take = await tier?.reserve(caller)
    } catch (e) {
      console.error(e)
    }
    let billed = false
    const bill = () => {
      billed = true
      if (tier) waitUntil(c, tier.commit(caller, take?.hold).catch((e) => console.error(e)))
    }
    if (take && !take.ok) {
      const limited = exceededBody(take, now, caller)
      c.res = isMcp
        ? c.json({ jsonrpc: '2.0', id: body?.id ?? null, result: { isError: true, content: [{ type: 'text', text: JSON.stringify(limited) }] } }, 200)
        : c.json(limited, 429)
    } else {
      if (isMcp && counted) c.set('onToolResult', (isError) => void (isError || bill()))
      await next()
      if (!isMcp && c.res.status >= 200 && c.res.status < 300) bill()
      const hold = take?.hold
      if (tier && hold && !billed) waitUntil(c, tier.release(caller, hold).catch((e) => console.error(e)))
    }
    if (take) for (const [name, value] of Object.entries(freeTierHeaders(billed || (isMcp && take.ok) ? { ...take, used: take.used + 1 } : take, now))) c.res.headers.set(name, value)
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
          caller: caller.kind === 'user' ? caller.userId : caller.key,
          day: jstDay(now).day,
        },
        { apiSecret: c.env.GA_API_SECRET, callerKey: c.env.API_CALLER_KEY }
      )
    )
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
    return mcpResponse(c.get('ctx'), c.req.raw, c.get('json'), new URL(c.req.url).origin, c.get('onToolResult'))
  })

  app.notFound((c) => c.json(errorBody('NOT_FOUND', '存在しないパスです'), 404))

  app.onError((e, c) => {
    if (e instanceof ApiError) {
      return c.json(errorBody(e.code, e.message, e.field), e.status)
    }
    if (e instanceof HTTPException) {
      if (e.res) return e.getResponse()
      return c.json(errorBody(HTTP_CODES[e.status] ?? 'INVALID_ARGUMENT', e.message), e.status)
    }
    console.error(e)
    return c.json(errorBody('INTERNAL', '内部エラー'), 500)
  })
  return app
}
