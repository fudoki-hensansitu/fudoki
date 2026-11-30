// GET /api/assembly-topics/:id: 議会の頁の論点の詳細（server/assembly-routes.ts）
import { defineHandler } from 'void'
import { assemblyTopicResponse } from '../../../server/assembly-routes'
import type { Env } from '../../../server/env'

// 壊れた % は論点の ID の形の検査で 400 にする
const decodeId = (raw: string) => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export const GET = defineHandler((c) => assemblyTopicResponse(c.env as unknown as Env, c.req.raw, decodeId(c.req.param('id')!)))
