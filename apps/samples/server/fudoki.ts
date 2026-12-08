export interface Fetcher {
  fetch(request: Request): Promise<Response>
}
export interface Env {
  FUDOKI?: Fetcher
}

const ORIGIN = 'https://fudoki.dev'

export const relayed = (path: string) => path === '/api/jurisdictions' || /^\/api\/jurisdictions\/\d{6}$/.test(path) || /^\/jurisdictions\/\d{6}\/(emblem\.svg|receipt\.png)$/.test(path) || path === '/og.png' || path === '/favicon.svg'

export function fudokiFetch(env: Env, from: Headers, target: string): Promise<Response> {
  const headers = new Headers(from)
  headers.delete('cookie')
  headers.delete('host')
  const req = new Request(`${ORIGIN}${target}`, { method: 'GET', headers })
  return env.FUDOKI && !import.meta.env.DEV ? env.FUDOKI.fetch(req) : fetch(req)
}
