import type { AuthEnv } from './auth'
import type { CounterNamespace } from './free-tier'
import type { Db } from './shared/repository/db'

export interface Env extends AuthEnv {
  DB: Db
  ASSEMBLY_DB: Db
  FREE_TIER?: CounterNamespace
  GA_API_SECRET?: string
  API_CALLER_KEY?: string
}
