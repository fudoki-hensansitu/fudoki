import { defineConfig } from 'void/config'
import { SW_REGISTER } from './pwa'
import { THEME_SCRIPT } from './nav/theme'
import { HOME_REDIRECT_SCRIPT } from './home/redirect'
import prefectures from '../../packages/jurisdictions/prefectures.json'
import { API_RELAY_PATH } from './server/api-origin'

const preview = process.env.CLOUDFLARE_PREVIEW_BUILD === 'true'
const dev = process.argv.includes('dev')
const localServices = process.env.DEV_LOCAL_SERVICES === 'true'

const shared = {
  ...(dev && process.env.DEV_WORKERS_AI !== 'true' ? {} : { ai: { binding: 'AI' } }),
  ...(dev && !localServices
    ? {}
    : {
        services: [
          { binding: 'WEB', service: 'fudoki-api', entrypoint: 'Web' },
          { binding: 'SOURCES', service: 'fudoki-api', entrypoint: 'SourcePages' },
          { binding: 'SAMPLES', service: 'fudoki-samples' },
        ],
      }),
  ratelimits: [
    { name: 'CHAT_RATE_LIMIT', namespace_id: '1002', simple: { limit: 10, period: 60 } },
    { name: 'VIEW_RATE_LIMIT', namespace_id: '1003', simple: { limit: 60, period: 60 } },
  ],
}
const vars = {
  CHAT_MODEL: '@cf/deepseek-ai/deepseek-v4.1-flash-1017',
  CHAT_REASONING_EFFORT: 'low',
  ...(dev && !localServices ? { API_RELAY: `http://127.0.0.1:5173${API_RELAY_PATH}` } : {}),
}

export default defineConfig({
  routing: {
    revalidate: {
      '/': 3600,
      '/towns': 3600,
      ...Object.fromEntries(Object.values(prefectures.slugs).flatMap((slug) => [[`/${slug}`, 3600], [`/${slug}/*`, 3600]])),
      '/data/compare-map.json': 3600,
      '/sitemap.xml': 3600,
      '/sitemap-projects.xml': 86400,
      '/jurisdictions/*/sitemap.xml': 86400,
      '/jurisdictions/*/og.png': 86400,
      '/jurisdictions/*/receipt.png': 86400,
    },
    revalidateQueryAllowlist: {
      ...Object.fromEntries(Object.values(prefectures.slugs).map((slug) => [`/${slug}/*`, ['account']])),
      '/': ['town'],
      '/towns': ['town', 'year'],
      '/jurisdictions/*/receipt.png': ['year'],
    },
  },
  head: {
    htmlAttrs: { lang: 'ja' },
    meta: [
      { charset: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-capable', content: 'yes' },
      { name: 'apple-mobile-web-app-title', content: '風土記' },
      { property: 'og:type', content: 'website' },
      { property: 'og:site_name', content: '風土記（fudoki）' },
      { property: 'og:locale', content: 'ja_JP' },
      { property: 'og:image', content: 'https://fudoki.dev/og.png' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { name: 'twitter:card', content: 'summary_large_image' },
    ],
    link: [
      { rel: 'icon', href: '/favicon.ico', sizes: '48x48' },
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'llms-txt', href: '/llms.txt' },
    ],
    script: [{ innerHTML: HOME_REDIRECT_SCRIPT }, { innerHTML: THEME_SCRIPT }, { innerHTML: SW_REGISTER }],
  },
  worker: {
    compatibility_date: '2026-08-23',
    vars: preview
      ?
        { ...vars, TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' }
      : {
          ...vars,
          TURNSTILE_SITE_KEY: '0x4AAAAAAFbNaowr2DVLbWDn',
        },
  },
  cloudflare: {
    name: 'fudoki',
    routes: [{ pattern: 'fudoki.dev', custom_domain: true }],
    workers_dev: false,
    observability: { enabled: true, head_sampling_rate: 1, traces: { enabled: true, head_sampling_rate: 0.01 } },
    ...shared,
    d1_databases: [
      preview
        ? { binding: 'DB', database_name: 'fudoki-web-preview', database_id: '5b2c16b3-f008-4901-8660-2c66db3c714d', migrations_dir: 'migrations' }
        : { binding: 'DB', database_name: 'fudoki-web', database_id: '760c7476-6e46-4b44-b174-1bfdd1b4f957', migrations_dir: 'migrations' },
    ],
    kv_namespaces: [{ binding: 'ISR_CACHE', id: preview ? '37ad90e0b46d4d6a996f1aa4e794fa58' : '381b42a1f4334609b917b794d9feb9b7' }],
    ...(preview
      ? {}
      : {
          analytics_engine_datasets: [{ binding: 'CHAT_USAGE', dataset: 'fudoki_web_chat' }],
        }),
  },
})
