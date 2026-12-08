import { OpenAPIHono, z } from '@hono/zod-openapi'
import { DEFAULT_PAGE_SIZE, errorBody, MAX_PAGE_SIZE } from './domain'
import { pageSizeDescription, type Ctx } from './usecase'

export type AppEnv = { Variables: { ctx: Ctx; json: unknown } }

export const queryPageSize = (max = MAX_PAGE_SIZE, def = DEFAULT_PAGE_SIZE, what?: string) =>
  z.coerce.number().int().min(1).max(max).default(def).describe(pageSizeDescription(max, def, what))

export const MAX_BODY_BYTES = 16 * 1024

export const ErrorBody = z.object({ error: z.object({ code: z.string(), message: z.string() }) })

const json = <S extends z.ZodType>(schema: S) => ({ 'application/json': { schema } })

export const getErrors = {
  400: { description: '入力が不正', content: json(ErrorBody) },
  404: { description: '見つからない', content: json(ErrorBody) },
  429: { description: '1日の無料枠を使い切った（https://docs.fudoki.dev/limits）', content: json(ErrorBody) },
  503: { description: '提供を止めている', content: json(ErrorBody) },
}

export const postErrors = {
  ...getErrors,
  413: { description: `body が ${MAX_BODY_BYTES} バイトを超える`, content: json(ErrorBody) },
  415: { description: 'Content-Type が application/json でない', content: json(ErrorBody) },
}

export const ok = <S extends z.ZodType>(schema: S) => ({ 200: { description: '成功', content: json(schema) } })

export const validationHook = (result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } }, c: { json: (body: unknown, status: 400) => Response }) => {
  if (result.success) return
  const message = result.error!.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; ')
  return c.json(errorBody('INVALID_ARGUMENT', message), 400)
}

export const routes = () => new OpenAPIHono<AppEnv>({ defaultHook: validationHook as never })
