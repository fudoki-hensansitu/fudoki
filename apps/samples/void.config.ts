import { defineConfig } from 'void/config'

export default defineConfig({
  head: {
    htmlAttrs: { lang: 'ja' },
    meta: [
      { charset: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'theme-color', content: '#ffffff' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: '風土記（fudoki）' },
      { property: 'og:locale', content: 'ja_JP' },
      { property: 'og:image', content: 'https://fudoki.dev/og.png' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    link: [{ rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' }],
  },
  worker: {
    compatibility_date: '2026-11-09',
  },
  cloudflare: {
    name: 'fudoki-samples',
    workers_dev: false,
    observability: { enabled: true, head_sampling_rate: 1 },
    services: [{ binding: 'FUDOKI', service: 'fudoki' }],
  },
})
