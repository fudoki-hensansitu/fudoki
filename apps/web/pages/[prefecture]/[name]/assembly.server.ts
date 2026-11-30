// 議会の頁（/tokyo/chuo/assembly）。会議録から束ねた論点と直近の傾向。会議録の無いまちは取り込みを頼む導線だけ（docs/prd/assembly-topics/dd.md の 6.）
import { HTTPException } from 'hono/http-exception'
import { defineHandler, defineHead } from 'void'
import { assemblyHead } from '../../../jurisdiction/html'
import { codeOfPath, jurisdictionPath } from '../../../jurisdiction/path'
import type { Env } from '../../../server/env'
import { loadCatalogEntry } from '../../../server/jurisdiction'
import { loadAssembly } from '../../../server/assembly-routes'
import { siteKey } from '../../../server/site-key'
import { notFound, PAGE_CACHE, unavailable } from '../_loader'
import type { AssemblyProps } from '../../../jurisdiction/assembly/page'

export const loader = defineHandler<AssemblyProps>(async (c) => {
  const env = c.env as unknown as Env
  const code = codeOfPath(`/${c.req.param('prefecture') ?? ''}/${c.req.param('name') ?? ''}`)
  if (!code) throw new HTTPException(404, { res: notFound() })
  try {
    const [entry, assembly] = await Promise.all([loadCatalogEntry(env, code), loadAssembly(env, code)])
    if (!entry) throw new HTTPException(404, { res: notFound() })
    c.header('Cache-Control', PAGE_CACHE)
    return { code, name: entry.name, path: jurisdictionPath(code), sitekey: siteKey(c), ...assembly }
  } catch (e) {
    if (e instanceof HTTPException) throw e
    throw new HTTPException(502, { res: unavailable() })
  }
})
export const head = defineHead<AssemblyProps>((_c, props) => assemblyHead(props.name, props.code))
