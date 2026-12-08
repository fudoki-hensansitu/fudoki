import { defineConfig } from '@cloudflare/config/public'

export default defineConfig({
  worker: {
    name: 'fudoki-docs',
    compatibilityDate: '2026-08-23',
    domains: ['docs.fudoki.dev'],
    workersDev: false,
    previewUrls: false,
    assets: { htmlHandling: 'drop-trailing-slash', notFoundHandling: '404-page' },
  },
})
