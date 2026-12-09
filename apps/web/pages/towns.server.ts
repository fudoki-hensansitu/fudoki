import { defineHandler, defineHead } from 'void'
import type { HomeProps } from '../home/home'
import { VISIONS } from '../jurisdiction/visions'
import { catalog, homeEntries, pageYearsOf } from '../server/jurisdiction-routes'
import { appYears } from '../server/app-data'
import { reiwa } from '../jurisdiction/types'
import type { Env } from '../server/env'

export type Props = HomeProps & { og?: { code: string; name: string; year: number } }

const ORIGIN = 'https://fudoki.dev'

const TITLE = 'まちを選ぶ｜風土記'
const DESCRIPTION = '風土記は、まちが決めたこと、進めている事業、議会で話されていることを記録し、わかりやすく見せるサイトです。ほかのまちと同じ物差しで比べられ、出典の資料まで辿れます。'

export const loader = defineHandler<Props>(async (c) => {
  c.header('Cache-Control', 'public, max-age=300')
  const env = c.env as unknown as Env
  let failed = false
  const fail = () => ((failed = true), [])
  const [entries, jurisdictions] = await Promise.all([homeEntries(env).catch(fail), catalog(env).catch(fail)])
  if (failed) c.header('x-revalidate', '0')
  const featured = jurisdictions
    .filter((j) => j.evaluationYears.length > 0 || VISIONS[j.code])
    .sort((a, b) => Number(b.evaluationYears.length > 0) - Number(a.evaluationYears.length > 0))
    .flatMap((j) => {
      const e = entries.find((x) => x.code === j.code)
      const years = pageYearsOf(j)
      const evalYear = j.evaluationYears.filter((y) => years.includes(y)).at(-1)
      return e ? [{ code: j.code, name: e.name, path: e.path, prefecture: e.prefecture, vision: VISIONS[j.code]?.text, ...(evalYear !== undefined ? { evalYear } : {}) }] : []
    })
  const q = new URL(c.req.url)
  const code = q.searchParams.get('town') ?? ''
  const yearText = q.searchParams.get('year') ?? ''
  const j = /^\d{6}$/.test(code) ? jurisdictions.find((x) => x.code === code) : undefined
  const e = j ? entries.find((x) => x.code === code) : undefined
  const years = j ? appYears(j).map((y) => y.year) : []
  const year = /^\d{4}$/.test(yearText) && years.includes(Number(yearText)) ? Number(yearText) : years[0]
  const og = e && year !== undefined ? { code, name: e.name, year } : undefined
  return { townListLoaded: entries.length > 0, featured, ...(og ? { og } : {}) }
})

export const head = defineHead<Props>((_c, props) => {
  const s = props.og
  const title = s ? `${s.name}の1人あたりのレシート（${reiwa(s.year)}）｜風土記` : TITLE
  const og = s
    ? [
        { property: 'og:image', content: `${ORIGIN}/jurisdictions/${s.code}/receipt.png?year=${s.year}` },
        { property: 'og:url', content: `${ORIGIN}/towns?town=${s.code}&year=${s.year}` },
      ]
    : [{ property: 'og:url', content: `${ORIGIN}/towns` }]
  return {
    title,
    meta: [
      { name: 'description', content: DESCRIPTION },
      { property: 'og:title', content: title },
      { property: 'og:description', content: DESCRIPTION },
      ...og,
    ],
    link: [{ rel: 'canonical', href: `${ORIGIN}/towns` }],
  }
})
