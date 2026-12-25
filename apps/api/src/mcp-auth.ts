import { getOAuthProtectedResourceMetadataUrl } from '@modelcontextprotocol/server'
import { bearerToken } from './auth'
import type { Env } from './env'

export const MAX_ACCESS_TOKEN_LENGTH = 8 * 1024
export const PLATFORM_RETRY_SECONDS = 30

const SCOPES = ['offline_access']
const RETRY_AFTER = { 'Retry-After': String(PLATFORM_RETRY_SECONDS) }

export const PROTECTED_RESOURCE_PATHS = ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']
export const TOOL_META = { securitySchemes: [{ type: 'oauth2', scopes: SCOPES }] }
export const UNVERIFIABLE_MESSAGE = 'ログインと無料枠を確かめられませんでした。時間をおいて試してください'

const LOGIN_MESSAGE = '風土記へのログインが要ります。AI のアプリで風土記に接続し直し、ログインしてください'

export interface McpLogin {
  resource: string
  authorizationServer: string
}

export const mcpLoginOf = ({ MCP_RESOURCE: resource, MCP_AUTHORIZATION_SERVER: authorizationServer }: Env): McpLogin | undefined =>
  resource && authorizationServer ? { resource, authorizationServer } : undefined

export const protectedResourceMetadata = ({ resource, authorizationServer }: McpLogin) => ({
  resource,
  authorization_servers: [authorizationServer],
  bearer_methods_supported: ['header'],
  scopes_supported: SCOPES,
})

export function accessTokenOf(header: string | undefined): { token: string } | { refused: 'missing' | 'invalid' } {
  const token = bearerToken(header)
  if (!token) return { refused: 'missing' }
  return token.length > MAX_ACCESS_TOKEN_LENGTH ? { refused: 'invalid' } : { token }
}

const missingChallenge = ({ resource }: McpLogin) => `Bearer resource_metadata="${getOAuthProtectedResourceMetadataUrl(new URL(resource))}"`
const invalidChallenge = (login: McpLogin) => `${missingChallenge(login)}, error="invalid_token", error_description="The access token is missing, invalid or expired"`

export const loginRequiredResult = (login: McpLogin) => ({
  isError: true,
  content: [{ type: 'text' as const, text: LOGIN_MESSAGE }],
  _meta: { 'mcp/www_authenticate': [invalidChallenge(login)] },
})

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function requestOf(body: unknown) {
  const { id, method } = isRecord(body) ? body : {}
  return { id: typeof id === 'string' || typeof id === 'number' ? id : null, method }
}

export const jsonRpcError = (code: number, message: string, id: string | number | null = null) => ({ jsonrpc: '2.0', error: { code, message }, id })

export function loginRequired(login: McpLogin, reason: 'missing' | 'invalid', body: unknown): Response {
  const { id, method } = requestOf(body)
  const answer = method === 'tools/call' ? { jsonrpc: '2.0', id, result: { resultType: 'complete', ...loginRequiredResult(login) } } : jsonRpcError(-32000, LOGIN_MESSAGE, id)
  return Response.json(answer, { status: 401, headers: { 'WWW-Authenticate': reason === 'missing' ? missingChallenge(login) : invalidChallenge(login) } })
}

export const loginUnverifiable = (body: unknown) => Response.json(jsonRpcError(-32000, UNVERIFIABLE_MESSAGE, requestOf(body).id), { status: 503, headers: RETRY_AFTER })
