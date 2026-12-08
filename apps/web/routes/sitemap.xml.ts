import { defineHandler } from 'void'
import { sitemapResponse } from '../server/jurisdiction-routes'
import type { Env } from '../server/env'

export const GET = defineHandler((c) => sitemapResponse(c.env as unknown as Env))
