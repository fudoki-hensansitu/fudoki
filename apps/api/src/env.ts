// Worker の binding（cloudflare.config.ts）の型。root だけが読み、集約へは Ctx（shared/repository/db.ts）で渡す。
import type { Db } from './shared/repository/db'

export interface Env {
  DB: Db
}
