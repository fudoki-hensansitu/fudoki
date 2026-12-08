import { defineHandler } from 'void'
import { handleApi } from '../../server/api'

export const POST = defineHandler((c) => handleApi('/api/sessions', c))
export const GET = POST
