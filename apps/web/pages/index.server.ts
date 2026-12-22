import { defineHandler, defineHead } from 'void'
import type { LandingProps } from '../home/landing'
import { homeEntries } from '../server/jurisdiction-routes'
import type { Env } from '../server/env'

export type Props = LandingProps

const CANONICAL = 'https://fudoki.dev/'
const OG_IMAGE = 'https://fudoki.dev/og-home.png'
const ORGANIZATION = { '@context': 'https://schema.org', '@type': 'Organization', name: '風土記（fudoki）', url: CANONICAL, logo: 'https://fudoki.dev/icon.png', sameAs: ['https://github.com/fudoki-hensansitu', 'https://docs.fudoki.dev/'] }
const TITLE = '風土記 — 自治体のデータを AI に繋ぐ'
const DESCRIPTION = '風土記は、自治体の予算・決算・事業評価・議会の会議録を項目ごとに整え、出典つきで AI と開発者に渡す API プラットフォームです。MCP と REST で繋げます。'

export const loader = defineHandler<Props>(async (c) => {
  c.header('Cache-Control', 'public, max-age=300')
  const towns = await homeEntries(c.env as unknown as Env).catch(() => {
    c.header('Cache-Control', 'no-store')
    return []
  })
  return { towns: towns.map((t) => ({ code: t.code, name: t.name, prefecture: t.prefecture, path: t.path })) }
})

export const head = defineHead<Props>(() => ({
  title: TITLE,
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESCRIPTION },
    { property: 'og:url', content: CANONICAL },
    { property: 'og:image', content: OG_IMAGE },
  ],
  link: [{ rel: 'canonical', href: CANONICAL }],
  script: [{ type: 'application/ld+json', innerHTML: JSON.stringify(ORGANIZATION) }],
}))
