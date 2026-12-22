import { appYears } from './app-data'
import type { Env } from './env'
import { catalog } from './jurisdiction-routes'

export async function movedTo(env: Env, url: URL): Promise<string | undefined> {
  if (url.pathname === '/api') return `/${url.search}`
  const code = url.searchParams.get('town') ?? ''
  if (url.pathname !== '/' || !/^\d{6}$/.test(code)) return undefined
  const town = (await catalog(env).catch(() => [])).find((j) => j.code === code)
  if (!town) return undefined
  const year = url.searchParams.get('year')
  return `/spending/${code}${appYears(town).some((y) => String(y.year) === year) ? `?year=${year}` : ''}`
}
