import { defineHandler } from 'void'
import { projectSitemapIndexResponse } from '../server/jurisdiction-routes'
import type { Env } from '../server/env'

export const GET = defineHandler((c) => projectSitemapIndexResponse(c.env as unknown as Env))
