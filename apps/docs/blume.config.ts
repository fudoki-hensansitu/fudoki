import { defineConfig } from 'blume'
import { openapi } from 'blume/reference'
import { readFileSync } from 'node:fs'

const spec = JSON.parse(readFileSync('openapi.json', 'utf8')) as {
  paths: Record<string, Record<string, { operationId: string }>>
}
const operationRoutes = Object.values(spec.paths)
  .flatMap((methods) => Object.values(methods))
  .map((op) => `/reference/operations/${op.operationId.replaceAll('_', '-')}`)

export default defineConfig({
  title: '風土記 Docs',
  description: '自治体のデータを AI に繋ぐ風土記のドキュメント。予算・決算・事業評価・議会を、MCP と REST から出典つきで調べられます。',
  logo: { image: { light: '/logo.svg', dark: '/logo-dark.svg', alt: '風土記' }, text: '', href: 'https://fudoki.dev/' },
  content: { root: 'content' },
  i18n: { defaultLocale: 'ja', locales: [{ code: 'ja', label: '日本語' }] },
  theme: { accent: { light: '#2f5d43', dark: '#8fbfa2' }, mode: 'system' },
  deployment: { site: 'https://docs.fudoki.dev' },
  seo: {
    og: {
      logo: '/logo.svg',
      palette: { accent: '#2f5d43', background: '#ffffff', foreground: '#2b2723', muted: '#6b655c', border: '#ddd6c8' },
    },
  },
  navigation: {
    tabs: [
      { label: 'ガイド', path: '/' },
      { label: 'API リファレンス', path: '/reference' },
    ],
    sidebar: [
      '/',
      { label: 'AI に繋ぐ', items: ['/start', '/mcp', '/chatgpt', '/claude', '/codex', '/claude-code', '/cursor'] },
      { label: 'プログラムから使う', items: ['/rest', '/limits'] },
      { label: 'データ', items: ['/data', '/evaluations'] },
      { label: 'ヘルプ', items: ['/support', '/privacy', '/terms', '/commerce'] },
      { label: 'API リファレンス', root: '/reference', items: operationRoutes },
    ],
    repo: 'https://github.com/fudoki-hensansitu/fudoki',
  },
  footer: {
    copyright: '© 2026 風土記',
    socials: { x: 'https://x.com/fudokijp' },
  },
  redirects: [{ from: '/plugins', to: '/claude-code' }],
  reference: [openapi({ spec: './openapi.json', playground: false })],
})
