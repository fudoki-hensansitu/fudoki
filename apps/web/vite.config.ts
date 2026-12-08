import tailwindcss from '@tailwindcss/vite'
import { voidReact } from '@void/react/plugin'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { voidPlugin } from 'void'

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

export default defineConfig({
  plugins: [voidPlugin(), voidReact(), tailwindcss(), previewDomains()],
  resolve: { alias: { '@': fileURLToPath(new URL('./chat', import.meta.url)) } },
  server: { host: '127.0.0.1', port: 5173, strictPort: true },
})
