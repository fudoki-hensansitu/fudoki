import { defineHandler, defineHead } from 'void'
import type { HomeProps } from '../fiscal/home'
import { VISIONS } from '../jurisdiction/visions'
import { catalog, homeEntries, pageYearsOf } from '../server/jurisdiction-routes'
import type { Env } from '../server/env'

export type Props = HomeProps

const CANONICAL = 'https://fudoki.dev/fiscal'

const TITLE = '町の家計簿 — 役所の分厚い資料、読んでおきました。｜風土記'
const DESCRIPTION = '町の家計簿は、まちが決めたことと進めている事業を記録し、わかりやすく見せるサイトです。ほかのまちと同じ物差しで比べられ、出典の資料まで辿れます。'

export const loader = defineHandler<Props>(async (c) => {
  c.header('Cache-Control', 'public, max-age=300')
  const env = c.env as unknown as Env
  let failed = false
  const fail = () => ((failed = true), [])
  const [entries, jurisdictions] = await Promise.all([homeEntries(env).catch(fail), catalog(env).catch(fail)])
  if (failed) c.header('Cache-Control', 'no-store')
  const featured = jurisdictions
    .filter((j) => j.evaluationYears.length > 0 || VISIONS[j.code])
    .sort((a, b) => Number(b.evaluationYears.length > 0) - Number(a.evaluationYears.length > 0))
    .flatMap((j) => {
      const e = entries.find((x) => x.code === j.code)
      const years = pageYearsOf(j)
      const evalYear = j.evaluationYears.filter((y) => years.includes(y)).at(-1)
      return e ? [{ code: j.code, name: e.name, path: e.path, prefecture: e.prefecture, vision: VISIONS[j.code]?.text, ...(evalYear !== undefined ? { evalYear } : {}) }] : []
    })
  return { townListLoaded: entries.length > 0, featured }
})

export const head = defineHead<Props>(() => ({
  title: TITLE,
  meta: [
    { name: 'description', content: DESCRIPTION },
    { property: 'og:title', content: TITLE },
    { property: 'og:description', content: DESCRIPTION },
    { property: 'og:url', content: CANONICAL },
  ],
  link: [{ rel: 'canonical', href: CANONICAL }],
}))
