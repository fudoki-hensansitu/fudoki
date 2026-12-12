import { HTTPException } from 'hono/http-exception'
import type { Context } from 'hono'
import { readProjectFull } from '../../jurisdiction/app/api'
import { prefectureCodeOf } from '../../jurisdiction/emblems'
import { codeOfPath, jurisdictionPath } from '../../jurisdiction/path'
import { TAB_SLUGS } from '../../jurisdiction/types'
import type { ProjectProps } from '../../jurisdiction/project/page'
import type { Env } from '../../server/env'
import { apiCall, FudokiApiError } from '../../server/fudoki-api'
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
  const code = codeOfPath(path)
  if (!code) throw new HTTPException(404, { res: notFound() })
  let id: string
  try {
    id = decodeURIComponent(segment)
  } catch {
    throw new HTTPException(404, { res: notFound() })
  }
  if (!PROJECT_SEGMENT.test(id)) throw new HTTPException(404, { res: notFound() })
  const call = apiCall(c.env as unknown as Env)
  const [town, project] = await Promise.all([
    call('get_jurisdiction', { jurisdiction_code: code }).catch((e: unknown) => {
      throw new HTTPException(isMissing(e) ? 404 : 502, { res: isMissing(e) ? notFound() : unavailable() })
    }),
    within(readProjectFull(call, id), PROJECT_WAIT_MS).catch((e: unknown) => {
      if (isMissing(e)) throw new HTTPException(404, { res: notFound() })
      return undefined
    }),
  ])
  if (project && project.code !== code)
    throw new HTTPException(301, { res: new Response(null, { status: 301, headers: { Location: `${jurisdictionPath(project.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(id)}` } }) })
  c.header('Cache-Control', project ? PAGE_CACHE : 'no-store')
  const prefectureCode = prefectureCodeOf(code)
  return {
    town: { code, name: town.name, path: jurisdictionPath(code), prefecture: town.prefecture_name, prefecturePath: prefectureCode === code ? null : jurisdictionPath(prefectureCode) },
    id,
    ...(project ? { project } : {}),
    sitekey: siteKey(c),
  }
}
