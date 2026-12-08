// fudoki API プラットフォームの home（/api）。本文は landing/api.tsx が描く
import { defineHandler, defineHead } from 'void'

const TITLE = 'fudoki API プラットフォーム｜次の読み手は、AI。'
const DESCRIPTION = 'まちの予算・決算・事業・議会の記録を、全国同じ形・出典つきで。AI エージェントがそのまま読める MCP と REST で配っています。登録なし・API key なし・無料。'
const SERVICE = {
  '@context': 'https://schema.org',
  '@type': 'WebAPI',
  name: 'fudoki API プラットフォーム',
  url: 'https://fudoki.dev/api',
  documentation: 'https://docs.fudoki.dev/',
  provider: { '@type': 'Organization', name: '風土記（fudoki）', url: 'https://fudoki.dev/' },
}

export const loader = defineHandler((c) => {
  c.header('Cache-Control', 'public, max-age=300')
  return {}
})

export const head = defineHead(() => ({
  title: TITLE,
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESCRIPTION },
    { property: 'og:url', content: 'https://fudoki.dev/api' },
  ],
  link: [{ rel: 'canonical', href: 'https://fudoki.dev/api' }],
  script: [{ type: 'application/ld+json', innerHTML: JSON.stringify(SERVICE) }],
}))
