import { z } from 'zod'
import type { Env } from './env'
import { expenditureWebTools } from './expenditure/usecase'
import { projectWebTools } from './project/usecase'
import { ApiError } from './shared/domain'
import { isServing } from './shared/repository/serving'
import type { Ctx } from './shared/usecase'
import { scopesFor, suggestionsFor } from './suggestions'
import { TOOLS, tools } from './tools'
import type { Suggestion } from '../../../packages/fiscal/suggestions'

export const WEB_OPS = {
  ...TOOLS,
  get_expenditure_subject: expenditureWebTools.getSubject,
  search_expenditure_subjects: expenditureWebTools.searchSubjects,
  search_project_years: projectWebTools.search,
}

export type WebOpName = keyof typeof WEB_OPS
export type WebOpInput<N extends WebOpName> = z.input<(typeof WEB_OPS)[N]['input']>
export type WebOpOutput<N extends WebOpName> = z.output<(typeof WEB_OPS)[N]['output']>
export type WebResult<T> = { ok: true; value: T } | { ok: false; status: number; code: string; message: string }

export interface AssistantTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface AssistantToolResult {
  value: unknown
  suggestions: Suggestion[]
}

export interface WebRpc {
  call<N extends WebOpName>(name: N, input: WebOpInput<N>): Promise<WebResult<WebOpOutput<N>>>
  tools(): Promise<AssistantTool[]>
  runTool(name: string, input: unknown): Promise<WebResult<AssistantToolResult>>
}

type Target = { input: z.ZodObject; run: (ctx: Ctx, input: never) => Promise<unknown> }

async function runTarget(env: Env, target: Target | undefined, name: string, input: unknown): Promise<WebResult<unknown>> {
  const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message })
  if (!target) return fail(404, 'NOT_FOUND', `存在しない操作です: ${name}`)
  if (!(await isServing(env.DB))) return fail(503, 'UNAVAILABLE', '提供を停止しています')
  const parsed = target.input.safeParse(input)
  if (!parsed.success) return fail(400, 'INVALID_ARGUMENT', parsed.error.issues.map((i) => (i.path.length > 0 ? `${i.path.join('.')}: ${i.message}` : i.message)).join('; '))
  try {
    return { ok: true, value: await (target.run as (ctx: Ctx, input: unknown) => Promise<unknown>)({ db: env.DB, assembly: env.ASSEMBLY_DB }, parsed.data) }
  } catch (e) {
    if (e instanceof ApiError) return fail(e.status, e.code, e.message)
    console.error(e)
    return fail(500, 'INTERNAL', '内部エラー')
  }
}

export const callWebOp = (env: Env, name: string, input: unknown) => runTarget(env, Object.hasOwn(WEB_OPS, name) ? WEB_OPS[name as WebOpName] : undefined, name, input)

let assistantToolDefs: AssistantTool[] | undefined
export function assistantTools(): AssistantTool[] {
  assistantToolDefs ??= tools.map(({ name, description, input }) => {
    const { $schema: _, ...schema } = z.toJSONSchema(input, { io: 'input', target: 'draft-2020-12', unrepresentable: 'any' }) as Record<string, unknown>
    return { name, description, inputSchema: { type: 'object', ...schema } }
  })
  return assistantToolDefs
}

export async function callAssistantTool(env: Env, name: string, input: unknown): Promise<WebResult<AssistantToolResult>> {
  const def = tools.find((t) => t.name === name)
  if (!def) return { ok: false, status: 404, code: 'NOT_FOUND', message: `存在しない tool です: ${name}` }
  const result = await runTarget(env, def, name, input)
  if (!result.ok) return result
  let suggestions: Suggestion[] = []
  if (def.suggests) {
    try {
      suggestions = suggestionsFor(name, result.value, await scopesFor({ db: env.DB, assembly: env.ASSEMBLY_DB }, name, result.value))
    } catch (e) {
      console.error(e)
    }
  }
  return { ok: true, value: { value: result.value, suggestions } }
}
