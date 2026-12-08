import { defineHandler } from 'void'
import { jurisdictionSearchResponse } from '../../server/jurisdiction-routes'
import type { Env } from '../../server/env'

export const GET = defineHandler((c) => jurisdictionSearchResponse(c.env as unknown as Env, c.req.raw))
