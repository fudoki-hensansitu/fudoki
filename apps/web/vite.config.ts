import tailwindcss from '@tailwindcss/vite'
import { voidReact } from '@void/react/plugin'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { voidPlugin } from 'void'
import { API_ORIGIN, API_RELAY_PATH } from './server/api-origin.ts'

const PREVIEW_DOMAIN = 'fudoki.dev'
const WORKER_CONFIG = fileURLToPath(new URL('./.cloudflare/output/v1/workers/default/worker.config.json', import.meta.url))
const previewDomains = (): Plugin => ({
  name: 'fudoki:preview-domains',
  buildApp: {
    order: 'post',
    async handler() {
      if (!existsSync(WORKER_CONFIG)) return
      const config = JSON.parse(readFileSync(WORKER_CONFIG, 'utf8')) as { domains?: (string | { hostname: string })[] }
      if (!config.domains?.includes(PREVIEW_DOMAIN)) return
      config.domains = config.domains.map((d) => (d === PREVIEW_DOMAIN ? { hostname: d, production: true, previews: true } : d))
      writeFileSync(WORKER_CONFIG, JSON.stringify(config))
    },
  },
})

const DROPPED_HEADERS = new Set(['host', 'connection', 'content-length', 'content-encoding', 'transfer-encoding', 'keep-alive'])
const apiRelay = (): Plugin => ({
  name: 'fudoki:api-relay',
  enforce: 'pre',
  apply: 'serve',
  configureServer(server) {
    server.middlewares.use(API_RELAY_PATH, async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk as Buffer)
      const headers = new Headers()
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined && !DROPPED_HEADERS.has(k)) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
      try {
        const upstream = await fetch(`${API_ORIGIN}${req.url ?? '/'}`, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined })
        const body = Buffer.from(await upstream.arrayBuffer())
        res.statusCode = upstream.status
        upstream.headers.forEach((v, k) => {
          if (!DROPPED_HEADERS.has(k)) res.setHeader(k, v)
        })
        res.end(body)
      } catch (e) {
        res.statusCode = 502
        res.setHeader('content-type', 'text/plain; charset=utf-8')
        const reason = e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)
        const hint = process.env.HTTPS_PROXY ? `（proxy 越しなので、その環境のネットワーク許可に ${new URL(API_ORIGIN).host} が要ります）` : ''
        res.end(`${API_ORIGIN} に届きませんでした: ${reason}${hint}`)
      }
    })
  },
})

export default defineConfig({
  plugins: [apiRelay(), voidPlugin(), voidReact(), tailwindcss(), previewDomains()],
  resolve: { alias: { '@': fileURLToPath(new URL('./chat', import.meta.url)) } },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
