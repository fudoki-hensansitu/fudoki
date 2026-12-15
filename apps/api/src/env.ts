import type { CounterNamespace } from './free-tier'
import type { Db } from './shared/repository/db'

export interface Env {
  DB: Db
  ASSEMBLY_DB: Db
  FREE_TIER?: CounterNamespace
  GA_API_SECRET?: string
  API_CALLER_KEY?: string
}
