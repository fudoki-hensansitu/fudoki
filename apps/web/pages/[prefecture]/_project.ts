import { HTTPException } from 'hono/http-exception'
import type { Context } from 'hono'
import { readProjectFull } from '../../jurisdiction/app/api'
import { jurisdictionPath, prefecturePathOf } from '../../jurisdiction/path'
import type { ProjectProps } from '../../jurisdiction/project/page'
import type { Env } from '../../server/env'
import { apiCall, FudokiApiError } from '../../server/fudoki-api'
import { jurisdictionAt } from '../../server/jurisdiction'
import { jurisdictionCodeOf } from '../../resource-name'
import { siteKey } from '../../server/site-key'
import { notFound, PAGE_CACHE, unavailable } from './_loader'

const PROJECT_SEGMENT = /^[\w:.-]{1,160}$/
const PROJECT_WAIT_MS = 3000

const within = <T,>(p: Promise<T>, ms: number): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('deadline')), ms)))
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer))
}

const isMissing = (e: unknown) => e instanceof FudokiApiError && (e.status === 404 || e.status === 400)

export async function projectProps(c: Context, path: string, segment: string): Promise<ProjectProps> {
  let id: string
  try {
    id = decodeURIComponent(segment)
  } catch {
    throw new HTTPException(404, { res: notFound() })
  }
  if (!PROJECT_SEGMENT.test(id)) throw new HTTPException(404, { res: notFound() })
  const call = apiCall(c.env as unknown as Env)
  const town = await jurisdictionAt(call, path).catch(() => {
    throw new HTTPException(502, { res: unavailable() })
  })
  if (!town) throw new HTTPException(404, { res: notFound() })
  const code = jurisdictionCodeOf(town.name)
  const project = await within(readProjectFull(call, code, id), PROJECT_WAIT_MS).catch((e: unknown) => {
    if (isMissing(e)) throw new HTTPException(404, { res: notFound() })
    return undefined
  })
  c.header('Cache-Control', project ? PAGE_CACHE : 'no-store')
  return {
    town: { code, name: town.display_name, path: jurisdictionPath(town), prefecture: town.prefecture_name, prefecturePath: prefecturePathOf(town) },
    id,
    ...(project ? { project } : {}),
    sitekey: siteKey(c),
  }
}
