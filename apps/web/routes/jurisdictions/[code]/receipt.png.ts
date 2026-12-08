import { defineHandler } from 'void'
import { receiptOgInput } from '../../../server/jurisdiction-routes'
import { receiptOgSvg } from '../../../server/og-receipt'
import { renderPng } from '../../../server/og-render'
import type { Env } from '../../../server/env'

const MAX_AGE = 86400

export const GET = defineHandler(async (c) => {
  const env = c.env as unknown as Env
  const code = c.req.param('code') ?? ''
  const year = c.req.query('year')
  if (!/^\d{6}$/.test(code) || (year !== undefined && !/^\d{4}$/.test(year))) return c.notFound()
  const input = await receiptOgInput(env, code, year === undefined ? undefined : Number(year))
  if (!input) return c.redirect('/og.png', 302)
  const png = await renderPng(receiptOgSvg(input))
  return new Response(png, { headers: { 'Content-Type': 'image/png', 'Cache-Control': `public, max-age=${MAX_AGE}`, 'x-revalidate': String(MAX_AGE) } })
})
