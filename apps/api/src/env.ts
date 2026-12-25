import type { Db } from './shared/repository/db'
import type { UsageRpc } from './usage'

export interface Env {
  DB: Db
  ASSEMBLY_DB: Db
  PLATFORM?: UsageRpc
  MCP_RESOURCE?: string
  MCP_AUTHORIZATION_SERVER?: string
  GA_API_SECRET?: string
  API_CALLER_KEY?: string
}
