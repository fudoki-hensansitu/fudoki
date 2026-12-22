import { defineHandler } from 'void'

export const GET = defineHandler(() => new Response(null, { status: 301, headers: { Location: '/fiscal', 'Cache-Control': 'public, max-age=86400' } }))
