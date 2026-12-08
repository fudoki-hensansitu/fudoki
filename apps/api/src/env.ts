// Worker の binding（cloudflare.config.ts）の型。root だけが読み、集約へは Ctx（shared/repository/db.ts）で渡す。
import type { CounterNamespace } from './free-tier'
import type { Db } from './shared/repository/db'

export interface Env {
  DB: Db
  /** 無料枠を呼び出し元ごとに数える Durable Object（free-tier.ts）。無ければ数えない */
  FREE_TIER?: CounterNamespace
  /** GA4 の Measurement Protocol の api secret（Worker の secret。api-analytics.ts）。無ければ送らない */
  GA_API_SECRET?: string
}
