import { defineHandler } from 'void'
import { SERVICE_WORKER } from '../pwa'

export const GET = defineHandler(() => new Response(SERVICE_WORKER, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } }))
