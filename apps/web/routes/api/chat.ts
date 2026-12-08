import { defineHandler } from 'void'
import { handleApi } from '../../server/api'

export const POST = defineHandler((c) => handleApi('/api/chat', c))
export const GET = POST
