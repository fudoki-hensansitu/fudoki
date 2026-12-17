import type { AssistantTool, WebOpInput, WebOpName, WebOpOutput, WebRpc } from '@fudoki/api/rpc'
import { restPath } from '../../../packages/fiscal/names'
import { readSuggestions } from '../../../packages/fiscal/suggestions'
import { API_ORIGIN } from './api-origin'
import type { Env } from './env'

export type { AssistantTool, WebOpInput, WebOpName, WebOpOutput, WebRpc }

export { API_ORIGIN }
export const MCP_URL = `${API_ORIGIN}/mcp`

export class FudokiApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

type ApiSubject = WebOpOutput<'get_expenditure_subject'>
type PrintLocation = { format: 'pdf'; name: { page: number | null } } | { format: 'csv' }

export const pageOf = (l: PrintLocation) => (l.format === 'pdf' ? l.name.page : null)
export const cofogCodeOf = (s: ApiSubject) => (s.level === 'moku' && 'code' in s.cofog ? s.cofog.code : null)

export type ApiCall = <N extends WebOpName>(name: N, input: WebOpInput<N>) => Promise<WebOpOutput<N>>

let warned = false
export const fudokiApi = (env: Pick<Env, 'WEB' | 'API_RELAY'>): WebRpc => {
  if (env.WEB) return env.WEB
  if (!warned) {
    warned = true
    console.warn('WEB binding が無いので、公開の api（api.fudoki.dev）に読み替えます。手元の開発・試験のほかでは起きてはいけません')
  }
  const relay = env.API_RELAY
  if (!relay) return restRpc((r) => fetch(r))
  return restRpc((r) => {
    const url = new URL(r.url)
    return fetch(new Request(`${relay}${url.pathname}${url.search}`, r))
  })
}

export function apiCall(env: Pick<Env, 'WEB' | 'API_RELAY'>): ApiCall {
  const rpc = fudokiApi(env)
  return async (name, input) => {
    const r = await rpc.call(name, input)
    if (!r.ok) throw new FudokiApiError(r.status, r.code, r.message)
    return r.value
  }
}

const ANY_EXPENDITURE = 'jurisdictions/-/expenditures/-'
const ANY_REVENUE = 'jurisdictions/-/revenues/-'
const ANY_EVALUATION = 'jurisdictions/-/evaluations/-'

const REST: Record<WebOpName, readonly ['GET' | 'POST', string, string?]> = {
  list_jurisdictions: ['GET', '/v1/jurisdictions'],
  get_jurisdiction: ['GET', '/v1/{name}'],
  list_expenditures: ['GET', '/v1/{parent}/expenditures'],
  get_expenditure: ['GET', '/v1/{name}'],
  list_expenditure_subjects: ['GET', '/v1/{parent}/subjects'],
  get_expenditure_subject: ['GET', '/v1/{name}'],
  list_expenditure_details: ['GET', '/v1/{parent}/details'],
  get_expenditure_detail: ['GET', '/v1/{name}'],
  search_expenditure_subjects: ['POST', '/v1/{parent}/subjects:search', ANY_EXPENDITURE],
  search_expenditure_details: ['POST', '/v1/{parent}/details:search', ANY_EXPENDITURE],
  list_revenues: ['GET', '/v1/{parent}/revenues'],
  get_revenue: ['GET', '/v1/{name}'],
  list_revenue_subjects: ['GET', '/v1/{parent}/subjects'],
  get_revenue_subject: ['GET', '/v1/{name}'],
  list_revenue_details: ['GET', '/v1/{parent}/details'],
  get_revenue_detail: ['GET', '/v1/{name}'],
  search_revenue_subjects: ['POST', '/v1/{parent}/subjects:search', ANY_REVENUE],
  search_revenue_details: ['POST', '/v1/{parent}/details:search', ANY_REVENUE],
  list_evaluations: ['GET', '/v1/{parent}/evaluations'],
  get_evaluation: ['GET', '/v1/{name}'],
  list_evaluation_sheets: ['GET', '/v1/{parent}/sheets'],
  get_evaluation_sheet: ['GET', '/v1/{name}'],
  search_evaluation_sheets: ['POST', '/v1/{parent}/sheets:search', ANY_EVALUATION],
  count_evaluation_sheets: ['POST', '/v1/{parent}/sheets:count', ANY_EVALUATION],
  list_projects: ['GET', '/v1/{parent}/projects'],
  get_project: ['GET', '/v1/{name}'],
  list_project_years: ['GET', '/v1/{parent}/years'],
  search_project_years: ['POST', '/v1/{parent}/years:search', 'jurisdictions/-/projects/-'],
  list_assembly_meetings: ['GET', '/v1/{parent}/assembly-meetings'],
  get_assembly_meeting: ['GET', '/v1/{name}'],
  list_assembly_speeches: ['GET', '/v1/{parent}/speeches'],
  list_assembly_members: ['GET', '/v1/{parent}/assembly-members'],
  get_assembly_member: ['GET', '/v1/{name}'],
}

function restRequest(name: WebOpName, input: Record<string, unknown>): Request | null {
  if (!Object.hasOwn(REST, name)) return null
  const [method, template, anyParent] = REST[name]
  const rest: Record<string, unknown> = { ...input }
  rest.parent ??= anyParent
  const path = template.replace(/\{(name|parent)\}/g, (_, key: string) => {
    const v = rest[key]
    delete rest[key]
    return restPath(String(v))
  })
  if (method === 'POST') return new Request(`${API_ORIGIN}${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(rest) })
  const url = new URL(path, API_ORIGIN)
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) url.searchParams.set(k, String(v))
  return new Request(url)
}

export function restRpc(fetcher: (request: Request) => Promise<Response>): WebRpc {
  return {
    async call(name, input) {
      const req = restRequest(name, input as Record<string, unknown>)
      if (!req) return { ok: false, status: 404, code: 'NOT_FOUND', message: `REST に読み替えられない操作です: ${name}` }
      const res = await fetcher(req)
      const body = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null
      if (!res.ok) return { ok: false, status: res.status, code: body?.error?.code ?? 'UNAVAILABLE', message: body?.error?.message ?? `${name} ${res.status}` }
      return { ok: true, value: body as never }
    },
    async tools() {
      const result = (await mcpCall(fetcher, 'tools/list', {})) as { tools: AssistantTool[] }
      return result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
    },
    async runTool(name, input) {
      const r = (await mcpCall(fetcher, 'tools/call', { name, arguments: input })) as { isError?: boolean; content?: { text?: string }[]; structuredContent?: unknown; _meta?: unknown }
      if (r.isError) {
        const raw = r.content?.[0]?.text ?? name
        let body: { error?: { code?: string; message?: string } } = {}
        try {
          body = JSON.parse(raw)
        } catch {}
        return { ok: false, status: 400, code: body.error?.code ?? 'INVALID_ARGUMENT', message: body.error?.message ?? raw }
      }
      return { ok: true, value: { value: r.structuredContent, suggestions: readSuggestions(r._meta) } }
    },
  }
}

async function mcpCall(fetcher: (request: Request) => Promise<Response>, method: string, params: unknown): Promise<unknown> {
  const res = await fetcher(
    new Request(MCP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }),
  )
  const text = await res.text()
  const data = /^data: (.*)$/m.exec(text)
  const message = JSON.parse(data ? data[1]! : text) as { result?: unknown; error?: { message?: string } }
  if (!res.ok || message.error || message.result === undefined) throw new Error(message.error?.message ?? `MCP ${res.status}`)
  return message.result
}
