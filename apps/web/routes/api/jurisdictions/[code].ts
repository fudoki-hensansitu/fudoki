import { defineHandler } from 'void'
import { jurisdictionSnapshotResponse } from '../../../server/jurisdiction-routes'
import type { Env } from '../../../server/env'

export const GET = defineHandler((c) => jurisdictionSnapshotResponse(c.env as unknown as Env, c.req.raw, c.req.param('code')!))
