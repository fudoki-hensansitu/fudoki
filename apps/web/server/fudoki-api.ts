import type { AssistantTool, WebOpInput, WebOpName, WebOpOutput, WebRpc } from '@fudoki/api/rpc'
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

function restRequest(name: WebOpName, input: Record<string, unknown>): Request | null {
  const post = (path: string) => new Request(`${API_ORIGIN}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const id = (key: string) => encodeURIComponent(String(input[key]))
  switch (name) {
    case 'list_jurisdictions': {
      const url = new URL('/v1/jurisdictions', API_ORIGIN)
      for (const [k, v] of Object.entries(input)) if (v !== undefined) url.searchParams.set(k, String(v))
      return new Request(url)
    }
    case 'list_expenditures':
    case 'list_evaluations': {
      const url = new URL(name === 'list_expenditures' ? '/v1/expenditures' : '/v1/evaluations', API_ORIGIN)
      for (const [k, v] of Object.entries(input)) if (v !== undefined) url.searchParams.set(k, String(v))
      return new Request(url)
    }
    case 'get_jurisdiction':
      return new Request(`${API_ORIGIN}/v1/jurisdictions/${id('jurisdiction_code')}`)
    case 'get_project':
      return new Request(`${API_ORIGIN}/v1/projects/${id('project_id')}`)
    case 'get_assembly_meeting': {
      const url = new URL(`/v1/assembly-meetings/${id('meeting_id')}`, API_ORIGIN)
      for (const k of ['from_seq', 'page_size']) if (input[k] !== undefined) url.searchParams.set(k, String(input[k]))
      return new Request(url)
    }
    case 'search_expenditure_subjects':
      return post('/v1/expenditures/subjects:search')
    case 'search_expenditure_details':
      return post('/v1/expenditures/details:search')
    case 'search_revenue_subjects':
      return post('/v1/revenues/subjects:search')
    case 'search_revenue_details':
      return post('/v1/revenues/details:search')
    case 'get_expenditure_line': {
      const url = new URL(`/v1/expenditures/lines/${id('line_id')}`, API_ORIGIN)
      if (input.page_size !== undefined) url.searchParams.set('page_size', String(input.page_size))
      return new Request(url)
    }
    case 'search_evaluation_sheets':
      return post('/v1/evaluations/sheets:search')
    case 'search_projects':
      return post('/v1/projects:search')
    case 'get_revenue': {
      const url = new URL('/v1/revenues', API_ORIGIN)
      for (const [k, v] of Object.entries(input)) if (v !== undefined) url.searchParams.set(k, String(v))
      return new Request(url)
    }
    default:
      return null
  }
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
