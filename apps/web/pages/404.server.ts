import { defineHandler, defineHead } from 'void'

export const loader = defineHandler((c) => {
  c.header('Cache-Control', 'no-store')
  return {}
})

export const head = defineHead(() => ({
  title: '頁が見つかりません — 風土記',
  meta: [{ name: 'robots', content: 'noindex' }],
}))
