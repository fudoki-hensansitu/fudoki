import { API_ORIGIN } from './api-origin'
import type { ApiOperations } from './api-types'
import type { Env } from './env'

export type WebOpName = keyof ApiOperations
export type WebOpInput<N extends WebOpName> = ApiOperations[N]['input']
export type WebOpOutput<N extends WebOpName> = ApiOperations[N]['output']
export type WebResult<T> = { ok: true; value: T } | { ok: false; status: number; code: string; message: string }

export interface AssistantTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

export interface WebRpc {
  call<N extends WebOpName>(name: N, input: WebOpInput<N>): Promise<WebResult<WebOpOutput<N>>>
  tools(): Promise<AssistantTool[]>
}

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

type PrintLocation = { format: 'pdf'; name: { page: number | null } } | { format: 'csv' }

export const pageOf = (l: PrintLocation) => (l.format === 'pdf' ? l.name.page : null)

export type ApiCall = <N extends WebOpName>(name: N, input: WebOpInput<N>) => Promise<WebOpOutput<N>>

let warned = false
export const fudokiApi = (env: Pick<Env, 'WEB' | 'API_RELAY'>): WebRpc => {
  if (env.WEB) return env.WEB
  if (!warned) {
    warned = true
    console.warn('WEB binding が無いので、公開の api（api.fudoki.dev）に読み替えます。手元の開発・試験のほかでは起きてはいけません')
  }
  const relay = env.API_RELAY
  if (!relay) return mcpRpc((r) => fetch(r))
  return mcpRpc((r) => {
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

const STATUS: Record<string, number> = { NOT_FOUND: 404, RESOURCE_EXHAUSTED: 429, INTERNAL: 500, UNAVAILABLE: 503 }

export function mcpRpc(fetcher: (request: Request) => Promise<Response>): WebRpc {
  return {
    async call(name, input) {
      const r = (await mcpCall(fetcher, 'tools/call', { name, arguments: input })) as { isError?: boolean; content?: { text?: string }[]; structuredContent?: unknown }
      if (!r.isError) return { ok: true, value: r.structuredContent as never }
      const raw = r.content?.[0]?.text ?? name
      let error: { code?: string; message?: string } | undefined
      try {
        error = (JSON.parse(raw) as { error?: typeof error }).error
      } catch {}
      const code = error?.code ?? 'INVALID_ARGUMENT'
      return { ok: false, status: STATUS[code] ?? 400, code, message: error?.message ?? raw }
    },
    async tools() {
      const result = (await mcpCall(fetcher, 'tools/list', {})) as { tools: AssistantTool[] }
      return result.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }))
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
  let message: { result?: unknown; error?: { message?: string } } = {}
  try {
    message = JSON.parse(data ? data[1]! : text)
  } catch {}
  if (!res.ok || message.error || message.result === undefined) throw new FudokiApiError(res.ok ? 502 : res.status, 'UNAVAILABLE', message.error?.message ?? `MCP ${res.status}`)
  return message.result
}
