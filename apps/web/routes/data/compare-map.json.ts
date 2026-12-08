import { defineHandler } from 'void'
import { compareMapResponse } from '../../server/compare-map'
import type { Env } from '../../server/env'

export const GET = defineHandler((c) => compareMapResponse(c.env as unknown as Env))
