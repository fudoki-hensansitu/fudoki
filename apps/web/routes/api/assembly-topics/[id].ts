// GET /api/assembly-topics/:id: 議会の頁の論点の詳細（server/assembly-routes.ts）
import { defineHandler } from 'void'
import { assemblyTopicResponse } from '../../../server/assembly-routes'
import type { Env } from '../../../server/env'

export const GET = defineHandler((c) => assemblyTopicResponse(c.env as unknown as Env, c.req.raw, decodeURIComponent(c.req.param('id')!)))
