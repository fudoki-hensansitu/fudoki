import type { CatalogEntry } from '../server/jurisdiction'
import { assetPath } from './assets'
import { jurisdictionPath } from './path'
import { appPageYears, FINANCE_SLUG, formatYen, hasDocument, TAB_SLUGS, type PageData, type YearTab } from './types'
import { DOMAIN_FRAMES, OTHER_FRAME } from './domains'
import { QUESTIONS } from '@fudoki/fiscal/compare'
import type { ProjectFull } from './app/api'

const ORIGIN = 'https://fudoki.dev'
const LICENSE_URL = 'https://docs.fudoki.dev/terms'
const FIELDS = [...DOMAIN_FRAMES, OTHER_FRAME]
const inlineJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

export type Head = {
  title: string
  meta: { name?: string; property?: string; content: string }[]
  link: { rel: string; href: string }[]
  script?: { src?: string; innerHTML?: string; [key: string]: string | undefined }[]
}

const head = (title: string, description: string, canonical: string, extra: Partial<Head> = {}): Head => ({
  title,
  meta: [
    { name: 'description', content: description },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:url', content: canonical },
    ...(extra.meta ?? []),
  ],
  link: [{ rel: 'canonical', href: canonical }],
  ...(extra.script ? { script: extra.script } : {}),
})

export const reiwaFull = (year: number) => (year < 2019 ? `${year}年度` : year === 2019 ? '令和元年度' : `令和${year - 2018}年度`)

const latestBudget = (d: PageData) => d.headline?.budget ?? null
const latestSettledYear = (d: PageData) => d.settlementYears.at(-1)!

export type Opened = { year: number; kind: 'settlement' | 'initial'; yen: number; originTitle: string | null; areas?: { name: string; yen: number; other: boolean }[] }

export function pageDescription(d: PageData): string {
  const latest = d.headline?.settlement
  const budget = latestBudget(d)
  if (!latest) return yearHead(d, latestSettledYear(d)).description
  const top = latest.areas.find((a) => !a.other)
  const topText = top ? `${top.name}（${formatYen(top.yen)}）` : '—'
  if (budget) {
    return `${d.name}の${reiwaFull(budget.year)}当初予算の歳出は約${formatYen(budget.yen)}、${reiwaFull(latest.year)}決算（一般会計）の歳出は約${formatYen(latest.yen)}。決算でいちばん大きい分野は${topText}。予算書・決算書の歳出を事業の単位まで、出典の頁と並べて見られます。`
  }
  return `${d.name}の${reiwaFull(latest.year)}決算（一般会計）の歳出は約${formatYen(latest.yen)}。いちばん大きい分野は${topText}。決算書の歳出を事業の単位まで、出典の頁と並べて見られます。`
}

export type Section = { tab: YearTab }

const amountsOf = (d: PageData, year: number, opened?: Opened) => ({
  budget: opened?.year === year && opened.kind === 'initial' && opened.yen > 0 ? opened.yen : d.headline?.budget?.year === year ? d.headline.budget.yen : null,
  settlement: opened?.year === year && opened.kind === 'settlement' ? opened.yen : d.headline?.settlement?.year === year ? d.headline.settlement.yen : null,
})

export function pageTitle(d: PageData, year: number, section?: Section, opened?: Opened): string {
  const y = reiwaFull(year)
  const subject = (() => {
    if (!section) {
      if (year === defaultYear(d)) return latestBudget(d) ? 'の予算と決算' : 'の決算'
      const { budget, settlement } = amountsOf(d, year, opened)
      return budget && settlement ? 'の予算と決算' : budget ? 'の予算' : 'の決算'
    }
    return section.tab === 'projects' ? 'の事業一覧' : section.tab === 'money' ? 'の当初予算' : 'の決算'
  })()
  const docs = section?.tab === 'money' ? '予算書' : section?.tab === 'settled' ? '決算書' : subject === 'の予算' ? '予算書' : subject === 'の決算' ? '決算書' : '予算書・決算書'
  return `${d.name}${subject}（${y}）｜${docs}を事業の単位で｜風土記`
}

export function pageDescriptionOf(d: PageData, year: number, section?: Section, opened?: Opened): string {
  const y = reiwaFull(year)
  const { budget, settlement } = amountsOf(d, year, opened)
  if (!section) return d.headline && (year === appPageYears(d)[0] || year === defaultYear(d)) ? pageDescription(d) : yearHead(d, year, opened).description
  if (section.tab === 'projects')
    return `${d.name}の${y}の事業を、金額の大きい順に並べています。新しく始める事業・やめた事業や事業評価も、出典の資料と並べて見られます。`
  if (section.tab === 'money')
    return `${d.name}の${y}当初予算（一般会計）の歳出${budget ? `は約${formatYen(budget)}。その` : 'の'}お金の流れを、分野ごと・款項目ごとに図で見られます。予算書の頁と並べて確かめられます。`
  return `${d.name}の${y}決算（一般会計）の歳出${settlement ? `は約${formatYen(settlement)}。` : '。'}何にいくら使ったかを、分野ごと・款項目ごとに図で見られます。決算書の頁と並べて確かめられます。`
}

export function yearHead(d: PageData, year: number, opened?: Opened): { description: string; name: string } {
  const { budget, settlement } = amountsOf(d, year, opened)
  const y = reiwaFull(year)
  if (settlement) {
    const areas = year !== latestSettledYear(d) ? undefined : opened?.year === year ? opened.areas : d.headline?.settlement?.areas
    const top = areas?.find((a) => !a.other)
    return {
      description: `${d.name}の${y}決算（一般会計）の歳出は約${formatYen(settlement)}。${top ? `いちばん大きい分野は${top.name}（${formatYen(top.yen)}）。` : ''}決算書の歳出を事業の単位まで、出典の頁と並べて見られます。`,
      name: `${d.name}の歳出（${y}決算・一般会計）`,
    }
  }
  if (budget) {
    return {
      description: `${d.name}の${y}当初予算（一般会計）の歳出は約${formatYen(budget)}。予算書の歳出を事業の単位まで、出典の頁と並べて見られます。`,
      name: `${d.name}の歳出（${y}当初予算・一般会計）`,
    }
  }
  return {
    description: `${d.name}の${y}の事業と、その振り返り。出典の資料と並べて見られます。`,
    name: `${d.name}の事業（${y}）`,
  }
}

const defaultYear = (d: PageData) => latestBudget(d)?.year ?? latestSettledYear(d)

const sectionPath = (section?: Section) => (!section ? '' : `/${TAB_SLUGS[section.tab]}`)

export function pageHead(d: PageData, year?: number, section?: Section, opened?: Opened): Head {
  const latest = { year: latestSettledYear(d) }
  const budget = latestBudget(d)
  const base = jurisdictionPath(d.code)
  const shown = year ?? defaultYear(d)
  const past = year !== undefined && year !== appPageYears(d)[0] ? yearHead(d, shown, opened) : null
  const title = pageTitle(d, shown, section, opened)
  const missing = section && 'tab' in section && section.tab !== 'projects' ? (section.tab === 'money' ? 'initial' : 'settlement') : undefined
  if (missing && !hasDocument(d, shown, missing)) {
    const canonical = `${ORIGIN}${base}/${shown}${sectionPath(section)}`
    return head(title, `${d.name}の${reiwaFull(shown)}${missing === 'initial' ? '当初予算' : '決算'}はまだ収録していません。`, canonical, { meta: [{ name: 'robots', content: 'noindex' }] })
  }
  const description = pageDescriptionOf(d, shown, section, opened)
  const canonical = section ? `${ORIGIN}${base}/${year ?? appPageYears(d)[0] ?? shown}${sectionPath(section)}` : `${ORIGIN}${base}`
  const ld = {
    '@context': 'https://schema.org',
    '@type': 'Dataset',
    name: past?.name ?? (budget ? `${d.name}の歳出（${reiwaFull(budget.year)}当初予算・${reiwaFull(latest.year)}決算・一般会計）` : `${d.name}の歳出（${reiwaFull(latest.year)}決算・一般会計）`),
    keywords: [`${d.name} 決算`, ...(d.budgetYears.length > 0 ? [`${d.name} 予算`] : []), '歳出', '一般会計'],
    temporalCoverage: past ? `${shown}-04-01/${shown + 1}-03-31` : `${d.settlementYears[0]!}-04-01/${(budget?.year ?? latest.year) + 1}-03-31`,
    description,
    url: canonical,
    inLanguage: 'ja',
    license: LICENSE_URL,
    isAccessibleForFree: true,
    spatialCoverage: { '@type': 'Place', name: `${d.prefecture === d.name ? '' : d.prefecture}${d.name}`, address: { '@type': 'PostalAddress', addressCountry: 'JP', addressRegion: d.prefecture } },
    creator: { '@type': 'Organization', name: '風土記', url: `${ORIGIN}/` },
    ...(opened?.originTitle ? { isBasedOn: opened.originTitle } : {}),
  }
  const parent = d.prefecturePath ? [{ name: d.prefecture, path: d.prefecturePath }] : []
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: '風土記', path: '/' }, ...parent, { name: d.name, path: jurisdictionPath(d.code) }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${ORIGIN}${c.path}` })),
  }
  const own = !past && d.emblem && (d.headline?.settlement?.areas.length ?? 0) > 0
  const meta = own ? [{ property: 'og:image', content: `${ORIGIN}${assetPath(d.code, 'og.png')}` }] : []
  return head(title, description, canonical, { meta, script: [{ type: 'application/ld+json', innerHTML: inlineJson([ld, breadcrumb]) }] })
}

export function projectHead(d: PageData, p: ProjectFull): Head {
  const latest = Object.keys(p.y).map(Number).sort((a, b) => b - a)[0]
  const at = latest === undefined ? undefined : p.y[String(latest)]
  const y = latest === undefined ? '' : reiwaFull(latest)
  const title = `${d.name}の${p.name}${y ? `（${y}）` : ''}｜風土記`
  const amount = at?.s != null ? `${y}決算は約${formatYen(at.s)}${at.b != null ? `（当初予算は約${formatYen(at.b)}）` : ''}。` : at?.b != null ? `${y}当初予算は約${formatYen(at.b)}。` : ''
  const where = [p.dept ? `担当は${p.dept}` : null, p.path.filter(Boolean).length ? `科目は${p.path.filter(Boolean).join('・')}` : null].filter(Boolean).join('、')
  const description = `${d.name}の${p.name}。${amount}${where ? `${where}。` : ''}年度ごとの予算・決算を、予算書・決算書の頁と並べて見られます。`
  const canonical = `${ORIGIN}${jurisdictionPath(d.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(p.id)}`
  const parent = d.prefecturePath ? [{ name: d.prefecture, path: d.prefecturePath }] : []
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: '風土記', path: '/' }, ...parent, { name: d.name, path: jurisdictionPath(d.code) }, { name: p.name, path: `${jurisdictionPath(d.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(p.id)}` }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${ORIGIN}${c.path}` })),
  }
  const own = d.emblem && (d.headline?.settlement?.areas.length ?? 0) > 0
  const meta = own ? [{ property: 'og:image', content: `${ORIGIN}${assetPath(d.code, 'og.png')}` }] : []
  return head(title, description, canonical, { meta, script: [{ type: 'application/ld+json', innerHTML: inlineJson(breadcrumb) }] })
}

export const projectFallbackHead = (d: PageData, id: string): Head => {
  const h = pageHead(d, undefined, { tab: 'projects' })
  const canonical = `${ORIGIN}${jurisdictionPath(d.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(id)}`
  return { ...h, meta: h.meta.map((m) => (m.property === 'og:url' ? { ...m, content: canonical } : m)), link: h.link.map((l) => (l.rel === 'canonical' ? { ...l, href: canonical } : l)) }
}

export const emptyHead = (e: CatalogEntry): Head =>
  head(`${e.name}｜風土記`, `${e.name}の歳出は風土記にまだ収録されていません。`, `${ORIGIN}${jurisdictionPath(e.code)}`, { meta: [{ name: 'robots', content: 'noindex' }] })

export function financeHead(d: PageData): Head {
  const source = d.code.slice(2, 5) === '000' ? '地方財政状況調査' : '市町村別決算状況調'
  return head(`${d.name}の財政（借金・貯金）｜風土記`, `${d.name}の借金と貯金、事業に回ったお金を、総務省の${source}から年度を並べて見られます。`, `${ORIGIN}${jurisdictionPath(d.code)}/${FINANCE_SLUG}`)
}

export const assemblyHead = (name: string, code: string): Head =>
  head(`${name}の議会｜風土記`, `${name}の議会で何が話されているかを、会議録から AI が論点に束ねて見せます。論点ごとの発言の割合・取り上げた議員の数・議会での流れと、直近の傾向。`, `${ORIGIN}${jurisdictionPath(code)}/assembly`)

export const questionsHead = (d: PageData): Head =>
  head(`${d.name}のいま｜風土記`, `借金は多い？貯金はなぜ使わない？${d.name}のお金について気になる問いに、予算書・決算書の数字で答えます。答えからそのまま AI に続けて聞けます。`, `${ORIGIN}${jurisdictionPath(d.code)}`)

export const sitemapXml = (entries: CatalogEntry[], yearsOf: (e: CatalogEntry) => number[] = (e) => [...e.settlementYears].sort((a, b) => b - a)) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/towns</loc></url><url><loc>${ORIGIN}/compare</loc></url>${QUESTIONS.map((q) => `<url><loc>${ORIGIN}/compare/${q.slug}</loc></url>`).join('')}${entries
    .filter((e) => e.settlementYears.length > 0)
    .flatMap((e) => {
      const base = jurisdictionPath(e.code)
      const years = yearsOf(e)
      return [base, `${base}/${FINANCE_SLUG}`, ...years.flatMap((y) => {
        const page = `${base}/${y}`
        return [`${page}/${TAB_SLUGS.projects}`, ...(e.initialYears.includes(y) ? [`${page}/${TAB_SLUGS.money}`] : []), ...(e.settlementYears.includes(y) ? [`${page}/${TAB_SLUGS.settled}`] : [])]
      })]
    })
    .map((path) => `<url><loc>${ORIGIN}${path}</loc></url>`)
    .join('')}</urlset>\n`
