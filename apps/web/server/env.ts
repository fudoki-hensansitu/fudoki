export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}
export interface AnalyticsDataset {
  writeDataPoint(point: { indexes?: string[]; blobs?: string[]; doubles?: number[] }): void
}
export interface ChatLogStatement {
  bind(...values: unknown[]): ChatLogStatement
  all?<T = Record<string, unknown>>(): Promise<{ results: T[] }>
}
export interface WebDatabase {
  prepare(sql: string): ChatLogStatement
  batch(statements: ChatLogStatement[]): Promise<unknown>
}
export interface Fetcher {
  fetch(request: Request): Promise<Response>
}

export interface Env {
  AI?: unknown
  WEB?: import('./fudoki-api').WebRpc
  SOURCES?: import('./source-pages').SourcePagesRpc
  SAMPLES?: Fetcher
  CHAT_RATE_LIMIT?: RateLimiter
  VIEW_RATE_LIMIT?: RateLimiter
  CHAT_USAGE?: AnalyticsDataset
  DB?: WebDatabase
  CHAT_MODEL?: string
  CHAT_REASONING_EFFORT?: string
  TURNSTILE_SITE_KEY?: string
  TURNSTILE_SECRET_KEY?: string
  API_RELAY?: string
}
