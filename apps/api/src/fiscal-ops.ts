import { z } from 'zod'
import type { Env } from './env'
import { ApiError } from './shared/domain'
import { unavailableReason } from './shared/repository/serving'
import type { Ctx } from './shared/usecase'
import { TOOLS, tools } from './tools'

export type FiscalResult<T> = { ok: true; value: T } | { ok: false; status: number; code: string; message: string }

export interface AssistantTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

type Target = { input: z.ZodObject; run: (ctx: Ctx, input: never) => Promise<unknown> }

export async function callFiscalOp(env: Env, name: string, input: unknown): Promise<FiscalResult<unknown>> {
  const target: Target | undefined = Object.hasOwn(TOOLS, name) ? TOOLS[name as keyof typeof TOOLS] : undefined
  const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message })
  if (!target) return fail(404, 'NOT_FOUND', `存在しない操作です: ${name}`)
  const reason = await unavailableReason(env.DB)
  if (reason) return fail(503, 'UNAVAILABLE', reason)
  const parsed = target.input.safeParse(input)
  if (!parsed.success) return fail(400, 'INVALID_ARGUMENT', parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '))
  try {
    return { ok: true, value: await (target.run as (ctx: Ctx, input: unknown) => Promise<unknown>)({ db: env.DB, assembly: env.ASSEMBLY_DB }, parsed.data) }
  } catch (e) {
    if (e instanceof ApiError) return fail(e.code, e.status, e.message)
    console.error(e)
    return fail(500, 'INTERNAL', '内部エラー')
  }
}

let assistantToolDefs: AssistantTool[] | undefined
export function assistantTools(): AssistantTool[] {
  assistantToolDefs ??= tools.map(({ name, description, input }) => {
    const { $schema: _, ...schema } = z.toJSONSchema(input, { io: 'input', target: 'draft-2020-12', unrepresentable: 'any' }) as Record<string, unknown>
    return { name, description, inputSchema: { type: 'object', ...schema } }
  })
  return assistantToolDefs
}
