// REST の route が共有する Hono の型・応答の schema と、入力の検査の失敗を 400 にする hook。
import { OpenAPIHono, z } from '@hono/zod-openapi'
import { DEFAULT_PAGE_SIZE, errorBody, MAX_PAGE_SIZE } from './domain'
import { pageSizeDescription, type Ctx } from './usecase'

/** 資格情報を確かめた呼び出し元。問い合わせの処理（repository.ts・domain.ts）には渡さない */
export interface Caller {
  userId: string
  credential: 'api_key'
}

/** 集約の routes の Hono の型。ctx は root（app.ts）の middleware が要求ごとに置く。binding は root だけが読む */
export type AppEnv = { Variables: { ctx: Ctx; json: unknown; caller: Caller } }

/** REST の query の page_size（文字列で届くので整数にする）。MCP は shared/usecase の pageSize */
export const queryPageSize = (max = MAX_PAGE_SIZE, def = DEFAULT_PAGE_SIZE, what?: string) =>
  z.coerce.number().int().min(1).max(max).default(def).describe(pageSizeDescription(max, def, what))

export const MAX_BODY_BYTES = 16 * 1024

export const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

const json = <S extends z.ZodType>(schema: S) => ({ 'application/json': { schema } })

/** GET の route のエラー応答（API キーの検査を含む） */
export const getErrors = {
  400: { description: '入力が不正', content: json(ErrorBody) },
  401: { description: 'API キーが無い・無効', content: json(ErrorBody) },
  403: { description: 'API キーに権限が無い', content: json(ErrorBody) },
  429: { description: '呼び出しが多すぎる', content: json(ErrorBody) },
  404: { description: '見つからない', content: json(ErrorBody) },
  503: { description: '提供を止めている', content: json(ErrorBody) },
}

/** POST の route のエラー応答（body の検査を含む） */
export const postErrors = {
  ...getErrors,
  413: { description: `body が ${MAX_BODY_BYTES} バイトを超える`, content: json(ErrorBody) },
  415: { description: 'Content-Type が application/json でない', content: json(ErrorBody) },
}

export const ok = <S extends z.ZodType>(schema: S) => ({ 200: { description: '成功', content: json(schema) } })

/** 入力の検査の失敗を `{error: {code: INVALID_ARGUMENT}}` の 400 にする */
export const validationHook = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: { json: (body: unknown, status: 400) => Response }) => {
  if (result.success) return
  const message = result.error!.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ')
  return c.json(errorBody('INVALID_ARGUMENT', message), 400)
}

/** 集約の routes の入れ物 */
export const routes = () => new OpenAPIHono<AppEnv>({ defaultHook: validationHook as never })
