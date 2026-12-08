import { defineHandler } from 'void'
import { API_CATALOG, API_CATALOG_LINK, API_CATALOG_TYPE } from '../../server/agent-discovery'

export const GET = defineHandler(() => new Response(JSON.stringify(API_CATALOG), { headers: { 'Content-Type': API_CATALOG_TYPE, 'Cache-Control': 'public, max-age=3600', 'Access-Control-Allow-Origin': '*', Link: API_CATALOG_LINK } }))
