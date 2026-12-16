import { z } from 'zod'
import type { Env } from './env'
import { assemblyTools } from './assembly/usecase'
import { evaluationTools } from './evaluation/usecase'
import { expenditureTools } from './expenditure/usecase'
import { jurisdictionTools } from './jurisdiction/usecase'
import { projectTools } from './project/usecase'
import { revenueTools } from './revenue/usecase'
import { ApiError } from './shared/domain'
import { isServing } from './shared/repository/serving'
import type { Ctx } from './shared/usecase'
import { jurisdictionNames, suggestionsFor } from './suggestions'
import { tools } from './tools'
import type { Suggestion } from '../../../packages/fiscal/suggestions'

const op = <I extends z.ZodObject, O extends z.ZodType>(input: I, output: O, run: (ctx: Ctx, input: z.output<I>) => Promise<unknown>) => ({ input, output, run })
const ofTool = <T extends { input: z.ZodObject; output: z.ZodType; run(ctx: Ctx, input: never): Promise<unknown> }>(t: T) =>
  op(t.input as T['input'], t.output as T['output'], (ctx, input) => (t.run as (ctx: Ctx, input: unknown) => Promise<unknown>)(ctx, input))

export const WEB_OPS = {
  list_jurisdictions: ofTool(jurisdictionTools.list),
  get_jurisdiction: ofTool(jurisdictionTools.get),
  list_expenditures: ofTool(expenditureTools.list),
  search_expenditure_subjects: ofTool(expenditureTools.searchSubjects),
  search_expenditure_details: ofTool(expenditureTools.searchDetails),
  get_expenditure_line: ofTool(expenditureTools.getLine),
  list_revenues: ofTool(revenueTools.list),
  search_revenue_subjects: ofTool(revenueTools.searchSubjects),
  search_revenue_details: ofTool(revenueTools.searchDetails),
  get_revenue_line: ofTool(revenueTools.getLine),
  list_evaluations: ofTool(evaluationTools.list),
  get_evaluation: ofTool(evaluationTools.get),
  get_evaluation_sheet: ofTool(evaluationTools.getSheet),
  search_evaluation_sheets: ofTool(evaluationTools.searchSheets),
  count_evaluation_sheets: ofTool(evaluationTools.countSheets),
  get_project: ofTool(projectTools.get),
  search_projects: ofTool(projectTools.search),
  list_assembly_meetings: ofTool(assemblyTools.listMeetings),
  get_assembly_meeting: ofTool(assemblyTools.getMeeting),
  list_assembly_members: ofTool(assemblyTools.listMembers),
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

export async function callWebOp(env: Env, name: string, input: unknown): Promise<WebResult<unknown>> {
  const fail = (status: number, code: string, message: string) => ({ ok: false as const, status, code, message })
  const target = Object.hasOwn(WEB_OPS, name) ? WEB_OPS[name as WebOpName] : undefined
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

const ASSISTANT_TOOLS: { name: WebOpName; description: string; suggests: boolean }[] = [
  ...tools.map((t) => ({ name: t.name as WebOpName, description: t.description, suggests: !!t.suggests })),
  { name: 'count_evaluation_sheets', description: evaluationTools.countSheets.description, suggests: false },
]

let assistantToolDefs: AssistantTool[] | undefined
export function assistantTools(): AssistantTool[] {
  assistantToolDefs ??= ASSISTANT_TOOLS.map(({ name, description }) => {
    const { $schema: _, ...schema } = z.toJSONSchema(WEB_OPS[name].input, { io: 'input', target: 'draft-2020-12', unrepresentable: 'any' }) as Record<string, unknown>
    return { name, description, inputSchema: { type: 'object', ...schema } }
  })
  return assistantToolDefs
}

export async function callAssistantTool(env: Env, name: string, input: unknown): Promise<WebResult<AssistantToolResult>> {
  const def = ASSISTANT_TOOLS.find((t) => t.name === name)
  if (!def) return { ok: false, status: 404, code: 'NOT_FOUND', message: `存在しない tool です: ${name}` }
  const result = await callWebOp(env, name, input)
  if (!result.ok) return result
  let suggestions: Suggestion[] = []
  if (def.suggests) {
    try {
      suggestions = suggestionsFor(name, result.value, await jurisdictionNames({ db: env.DB, assembly: env.ASSEMBLY_DB }, result.value))
    } catch (e) {
      console.error(e)
    }
  }
  return { ok: true, value: { value: result.value, suggestions } }
}
