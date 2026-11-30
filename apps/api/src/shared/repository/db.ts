// D1 のうち使う部分だけの型と、要求ごとの依存（Ctx）。実際の D1Database はこれを満たし、テストは bun:sqlite で満たす。
import type { RelayNamespace } from './origin-pdf'

export interface Statement {
  bind(...values: unknown[]): Statement
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  first<T = Record<string, unknown>>(): Promise<T | null>
}

export interface Db {
  prepare(sql: string): Statement
  batch<T = Record<string, unknown>>(statements: Statement[]): Promise<{ results: T[] }[]>
}

/** 要求ごとの依存。usecase の処理と repository の問い合わせに渡す */
export interface Ctx {
  db: Db
  /** 出典の PDF の中継（Durable Object）。無い環境では中継を断る */
  originPdf?: RelayNamespace
}
