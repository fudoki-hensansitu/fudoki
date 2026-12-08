import { defineHandler } from 'void'
import { projectListResponse, projectOfIdResponse } from '../../server/project-routes'
import type { Env } from '../../server/env'

export const POST = defineHandler((c) => projectListResponse(c.env as unknown as Env, c.req.raw))
export const GET = defineHandler((c) => projectOfIdResponse(c.env as unknown as Env, c.req.raw))
