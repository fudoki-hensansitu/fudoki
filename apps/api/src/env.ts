// Worker の binding（cloudflare.config.ts）の型。root だけが読み、集約へは Ctx（shared/repository/db.ts）で渡す。
import type { Db } from './shared/repository/db'
import type { RelayNamespace } from './shared/repository/origin-pdf'

export interface Env {
  DB: Db
  ORIGIN_PDF?: RelayNamespace
}
