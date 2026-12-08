// fudoki API プラットフォームの home（/api）。本文は landing/api.tsx が描く
import { defineHandler, defineHead } from 'void'

const TITLE = 'fudoki API プラットフォーム｜あなたのエージェントを、全国のまちの記録に。'
const DESCRIPTION = '予算書も会議録も、エージェントの tool に。全国のまちの予算・決算・事業・議会の記録を、出典つきの JSON で。MCP の URL を渡すだけ。登録なし・API key なし・無料。'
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
