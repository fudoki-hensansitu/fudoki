import { defineHandler, defineHead } from 'void'
import { HTTPException } from 'hono/http-exception'
import { BASE, SITE_ORIGIN, pageTitle, type Snapshot, type TownEntry } from '../../spending/lib/fudoki'
import { DESCRIPTION } from '../../spending/lib/copy'
import { fudokiFetch, type Env } from '../../server/fudoki'
import { loadSnapshot } from '../../spending/server/snapshot'

export type Props = { d: Snapshot; town: TownEntry }

const notFound = () => new HTTPException(404, { res: new Response('Not Found\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }) })

export const loader = defineHandler<Props>(async (c) => {
  const env = c.env as unknown as Env
  const code = c.req.param('code') ?? ''
  const yearText = c.req.query('year')
  if (!/^\d{6}$/.test(code) || (yearText !== undefined && !/^\d{4}$/.test(yearText))) throw notFound()
  const headers = c.req.raw.headers
  const [d, towns] = await Promise.all([
    loadSnapshot(env, headers, code, yearText === undefined ? undefined : Number(yearText)),
    fudokiFetch(env, headers, `/api/jurisdictions?code=${code}`).then((r) => (r.ok ? (r.json() as Promise<TownEntry[]>) : [])),
  ])
  const town = towns[0]
  if (!d || !town || !d.years[String(d.year)]) throw notFound()
  const settled = Object.entries(d.kinds).filter(([, k]) => k === 'settlement').map(([y]) => Number(y)).sort((a, b) => b - a)[0]
  if (yearText === undefined && d.kinds[String(d.year)] !== 'settlement' && settled !== undefined) {
    const s = await loadSnapshot(env, headers, code, settled)
    if (s && s.years[String(s.year)]) return { d: s, town }
  }
  return { d, town }
})

export const head = defineHead<Props>((_c, { d, town }) => {
  const title = pageTitle(town.name, d.year)
  const url = `${SITE_ORIGIN}${BASE}/${town.code}?year=${d.year}`
  return {
    title,
    meta: [
      { name: 'description', content: DESCRIPTION },
      { property: 'og:title', content: title },
      { property: 'og:description', content: DESCRIPTION },
      { property: 'og:url', content: url },
      { property: 'og:image', content: `${SITE_ORIGIN}/jurisdictions/${town.code}/receipt.png?year=${d.year}` },
    ],
    link: [{ rel: 'canonical', href: url }],
  }
})
