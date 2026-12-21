export interface Statement {
  bind(...values: unknown[]): Statement
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>
  first<T = Record<string, unknown>>(): Promise<T | null>
}

export interface Db {
  prepare(sql: string): Statement
  batch<T = Record<string, unknown>>(statements: Statement[]): Promise<{ results: T[] }[]>
}

export interface Ctx {
  db: Db
  assembly: Db
}

export interface ParentCheck {
  found: Statement
  notFound: () => Error
}

export const D1_MAX_BINDS_PER_STATEMENT = 100
