import { defineHandler } from 'void'
import { assemblyTopicResponse } from '../../../server/assembly-routes'
import type { Env } from '../../../server/env'

const decodeId = (raw: string) => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export const GET = defineHandler((c) => assemblyTopicResponse(c.env as unknown as Env, c.req.raw, decodeId(c.req.param('id')!)))
