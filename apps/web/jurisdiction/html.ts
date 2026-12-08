// 自治体の個別ページ（/tokyo/nakano）の <head> と sitemap。本文は pages/ の React（jurisdiction/app/app-page.tsx）を
// Void がサーバーで書き、同じ props で hydrate する。ここは頁ごとの title・説明・canonical・JSON-LD を組む
import type { CatalogEntry } from '../server/jurisdiction'
import { assetPath } from './assets'
import { jurisdictionPath } from './path'
import { appPageYears, FINANCE_SLUG, formatYen, hasDocument, TAB_SLUGS, type PageData, type YearTab } from './types'
import { DOMAIN_FRAMES, OTHER_FRAME } from './domains'
import { QUESTIONS } from '@fudoki/fiscal/compare'
import type { ProjectFull } from './app/api'

const ORIGIN = 'https://fudoki.dev'
/** 風土記のデータを配る条件（利用規約）。構造化データの Dataset の license に書く */
const LICENSE_URL = 'https://docs.fudoki.dev/terms'
const FIELDS = [...DOMAIN_FRAMES, OTHER_FRAME]
/** JSON を script の中に置くときに </script> や <!-- で抜けないようにする */
const inlineJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

/** Void の head()（HeadDescriptor）に渡す形 */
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

/** 検索で打たれる「令和6年度」の形。画面は R 表記（reiwa）だが、title・説明文だけは検索語に合わせる。2019年より前は西暦のまま */
export const reiwaFull = (year: number) => (year < 2019 ? `${year}年度` : year === 2019 ? '令和元年度' : `令和${year - 2018}年度`)

/** 決算より後の、金額のある当初予算のうちいちばん新しいもの */
/** 金額の欠けた予算と、目の行が無く 0 円になった予算（款だけの出典など）は使わない。自治体の歳出の総額が本当に 0 円になることは無い */
const latestBudget = (d: PageData) => d.headline?.budget ?? null
/** 頁で見せる最新の決算の年度 */
const latestSettledYear = (d: PageData) => d.settlementYears.at(-1)!

/** 開いた年度の総額と出典（本文の款項目から作る）。読めなかった頁には無い */
export type Opened = { year: number; kind: 'settlement' | 'initial'; yen: number; originTitle: string | null; areas?: { name: string; yen: number; other: boolean }[] }

/** 個別ページの説明文。検索結果に出るので、金額は API の値だけで書く（人口や仮の値は入れない） */
export function pageDescription(d: PageData): string {
  const latest = d.headline?.settlement
  const budget = latestBudget(d)
  // 金額を読めなかった頁（CDN に置かない）は金額を書かない
  if (!latest) return yearHead(d, latestSettledYear(d)).description
  // 分野は COFOG の大分類（areas は大きい順で「その他」が最後）
  const top = latest.areas.find((a) => !a.other)
  const topText = top ? `${top.name}（${formatYen(top.yen)}）` : '—'
  if (budget) {
    return `${d.name}の${reiwaFull(budget.year)}当初予算の歳出は約${formatYen(budget.yen)}、${reiwaFull(latest.year)}決算（一般会計）の歳出は約${formatYen(latest.yen)}。決算でいちばん大きい分野は${topText}。予算書・決算書の歳出を事業の単位まで、出典の頁と並べて見られます。`
  }
  return `${d.name}の${reiwaFull(latest.year)}決算（一般会計）の歳出は約${formatYen(latest.yen)}。いちばん大きい分野は${topText}。決算書の歳出を事業の単位まで、出典の頁と並べて見られます。`
}

/** 頁の区分。自治体の頁そのもの（無し）・タブの頁。財政のタブは financeHead */
export type Section = { tab: YearTab }

/** その年度の当初予算と決算（一般会計）の歳出の総額。金額の欠けたものは無いことにする */
const amountsOf = (d: PageData, year: number, opened?: Opened) => ({
  budget: opened?.year === year && opened.kind === 'initial' && opened.yen > 0 ? opened.yen : d.headline?.budget?.year === year ? d.headline.budget.yen : null,
  settlement: opened?.year === year && opened.kind === 'settlement' ? opened.yen : d.headline?.settlement?.year === year ? d.headline.settlement.yen : null,
})

/** 頁の title。「◯◯区の予算と決算（令和8年度）｜予算書・決算書を事業の単位で｜風土記」のように、何の頁か・年度・並べている資料・サイト名にする。
 * 検索語の「◯◯区 予算」「◯◯区 決算」「◯◯区 予算書」「令和8年度」を入れる */
export function pageTitle(d: PageData, year: number, section?: Section, opened?: Opened): string {
  const y = reiwaFull(year)
  const subject = (() => {
    if (!section) {
      // 入口（最新の年度）は予算と決算の両方を説明文に書くので両方を入れる。過去の年度はその年度にある金額で決める
      if (year === defaultYear(d)) return latestBudget(d) ? 'の予算と決算' : 'の決算'
      const { budget, settlement } = amountsOf(d, year, opened)
      return budget && settlement ? 'の予算と決算' : budget ? 'の予算' : 'の決算'
    }
    return section.tab === 'projects' ? 'の事業一覧' : section.tab === 'money' ? 'の当初予算' : 'の決算'
  })()
  // 「◯◯区 予算書」「◯◯市 決算書」で探す人が多いので、頁が並べている資料の名前を添える（事業一覧は予算書・決算書の両方から作る）
  const docs = section?.tab === 'money' ? '予算書' : section?.tab === 'settled' ? '決算書' : subject === 'の予算' ? '予算書' : subject === 'の決算' ? '決算書' : '予算書・決算書'
  return `${d.name}${subject}（${y}）｜${docs}を事業の単位で｜風土記`
}

/** 頁の説明文。検索結果に出るので、金額は API の値だけで書く（人口や仮の値は入れない）。タブ・分野の頁はその頁に何があるかを書く */
export function pageDescriptionOf(d: PageData, year: number, section?: Section, opened?: Opened): string {
  const y = reiwaFull(year)
  const { budget, settlement } = amountsOf(d, year, opened)
  // 入口の説明文は最新の決算・当初予算の金額（headline）で書く。headline の無い頁（過去の年度）はその年度の金額で書く
  if (!section) return d.headline && (year === appPageYears(d)[0] || year === defaultYear(d)) ? pageDescription(d) : yearHead(d, year, opened).description
  if (section.tab === 'projects')
    return `${d.name}の${y}の事業を、金額の大きい順に並べています。新しく始める事業・やめた事業や事業評価も、出典の資料と並べて見られます。`
  if (section.tab === 'money')
    return `${d.name}の${y}当初予算（一般会計）の歳出${budget ? `は約${formatYen(budget)}。その` : 'の'}お金の流れを、分野ごと・款項目ごとに図で見られます。予算書の頁と並べて確かめられます。`
  return `${d.name}の${y}決算（一般会計）の歳出${settlement ? `は約${formatYen(settlement)}。` : '。'}何にいくら使ったかを、分野ごと・款項目ごとに図で見られます。決算書の頁と並べて確かめられます。`
}

/** 既定でない年度の頁（/tokyo/shinagawa/2024）の説明文と Dataset の名前。その年度に載っている決算か当初予算の金額で書く */
export function yearHead(d: PageData, year: number, opened?: Opened): { description: string; name: string } {
  const { budget, settlement } = amountsOf(d, year, opened)
  const y = reiwaFull(year)
  if (settlement) {
    // いちばん大きい分野は最新の決算の年度だけ書く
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

/** 年度の段の無い入口の頁の年度。説明文（pageDescription）と同じく、金額のある最新の当初予算か、無ければ最新の決算の年度 */
const defaultYear = (d: PageData) => latestBudget(d)?.year ?? latestSettledYear(d)

/** 頁の path の、年度の段より後ろ（/projects） */
const sectionPath = (section?: Section) => (!section ? '' : `/${TAB_SLUGS[section.tab]}`)

/** 自治体の頁の head。year は年度の段のある頁のときだけ渡す。section は分野・タブの頁 */
export function pageHead(d: PageData, year?: number, section?: Section, opened?: Opened): Head {
  const latest = { year: latestSettledYear(d) }
  const budget = latestBudget(d)
  const base = jurisdictionPath(d.code)
  const shown = year ?? defaultYear(d)
  const past = year !== undefined && year !== appPageYears(d)[0] ? yearHead(d, shown, opened) : null
  const title = pageTitle(d, shown, section, opened)
  // 予算・決算のタブは収録の無い年度にもある（中身は「まだ収録していません」）。検索に載せず、資料を名乗る Dataset も出さない
  const missing = section && 'tab' in section && section.tab !== 'projects' ? (section.tab === 'money' ? 'initial' : 'settlement') : undefined
  if (missing && !hasDocument(d, shown, missing)) {
    const canonical = `${ORIGIN}${base}/${shown}${sectionPath(section)}`
    return head(title, `${d.name}の${reiwaFull(shown)}${missing === 'initial' ? '当初予算' : '決算'}はまだ収録していません。`, canonical, { meta: [{ name: 'robots', content: 'noindex' }] })
  }
  const description = pageDescriptionOf(d, shown, section, opened)
  // 自治体の頁そのもの（/tokyo/nakano）は最新の年度の予算のタブを正規にする。タブの頁は年度の段つきの URL を正規にし、年度の段の無いタブの頁は最新の年度へ転送する
  // タブの頁の年度は、本文・年度チップ・sitemap と同じ頁の最新の年度（金額の読めない当初予算の年度でも）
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
    // 配る条件（docs.fudoki.dev の利用規約）。Google のデータセット検索は license の無い Dataset に警告を出す
    license: LICENSE_URL,
    isAccessibleForFree: true,
    // spatialCoverage は Place を求める。AdministrativeArea は Place の下位の型だが、警告が出るので Place に名前と住所の国・地域を書く
    spatialCoverage: { '@type': 'Place', name: `${d.prefecture === d.name ? '' : d.prefecture}${d.name}`, address: { '@type': 'PostalAddress', addressCountry: 'JP', addressRegion: d.prefecture } },
    creator: { '@type': 'Organization', name: '風土記', url: `${ORIGIN}/` },
    ...(opened?.originTitle ? { isBasedOn: opened.originTitle } : {}),
  }
  // 検索結果にパンくず（風土記 › 東京都 › 品川区）を出す。都道府県の頁が無ければ都道府県を挟まない
  const parent = d.prefecturePath ? [{ name: d.prefecture, path: d.prefecturePath }] : []
  const breadcrumb = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [{ name: '風土記', path: '/' }, ...parent, { name: d.name, path: jurisdictionPath(d.code) }].map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${ORIGIN}${c.path}` })),
  }
  // 紋章と決算のある自治体の最新の頁は、OG 画像を自治体のもの（routes/jurisdictions/[code]/og.png.ts が最新の決算の総額・分野から描く）に差し替える。
  // 画像の金額は最新の決算なので、過去の年度の頁は全頁共通の画像のまま。
  const own = !past && d.emblem && (d.headline?.settlement?.areas.length ?? 0) > 0
  const meta = own ? [{ property: 'og:image', content: `${ORIGIN}${assetPath(d.code, 'og.png')}` }] : []
  return head(title, description, canonical, { meta, script: [{ type: 'application/ld+json', innerHTML: inlineJson([ld, breadcrumb]) }] })
}

/** 事業の頁（/tokyo/shinagawa/projects/<project_id>）の head。事業は年度をまたぐので、題には事業の最新の年度を書き、
 * 説明文はその年度の決算（無ければ当初予算）の額と、担当の課・款項目を書く。canonical は年度の段の無い事業の頁 */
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
  // OG 画像は自治体の最新の頁と同じもの（紋章と最新の決算の分野があるときだけ。pageHead と同じ条件）
  const own = d.emblem && (d.headline?.settlement?.areas.length ?? 0) > 0
  const meta = own ? [{ property: 'og:image', content: `${ORIGIN}${assetPath(d.code, 'og.png')}` }] : []
  return head(title, description, canonical, { meta, script: [{ type: 'application/ld+json', innerHTML: inlineJson(breadcrumb) }] })
}

/** 事業の頁で中身を読めなかったとき（API に繋がらない・待ちきれない）の head。題・説明は事業のタブのものだが、canonical は事業の頁自身にする */
export const projectFallbackHead = (d: PageData, id: string): Head => {
  const h = pageHead(d, undefined, { tab: 'projects' })
  const canonical = `${ORIGIN}${jurisdictionPath(d.code)}/${TAB_SLUGS.projects}/${encodeURIComponent(id)}`
  return { ...h, meta: h.meta.map((m) => (m.property === 'og:url' ? { ...m, content: canonical } : m)), link: h.link.map((l) => (l.rel === 'canonical' ? { ...l, href: canonical } : l)) }
}

/** 収録がまだ無い自治体。検索の対象にはしない */
export const emptyHead = (e: CatalogEntry): Head =>
  head(`${e.name}｜風土記`, `${e.name}の歳出は風土記にまだ収録されていません。`, `${ORIGIN}${jurisdictionPath(e.code)}`, { meta: [{ name: 'robots', content: 'noindex' }] })

/** 財政のタブの頁（/tokyo/shinagawa/finance）の head。財政は年度をまたぐ指標なので年度の段を持たない */
export function financeHead(d: PageData): Head {
  // 出典は市区町村が市町村別決算状況調、都道府県が地方財政状況調査（finance.tsx と同じ）
  const source = d.code.slice(2, 5) === '000' ? '地方財政状況調査' : '市町村別決算状況調'
  return head(`${d.name}の財政（借金・貯金・財政の指標）｜風土記`, `${d.name}の借金と貯金、事業に回ったお金、実質収支などの財政の指標を、総務省の${source}から年度を並べて見られます。`, `${ORIGIN}${jurisdictionPath(d.code)}/${FINANCE_SLUG}`)
}

/** 議会の頁（/tokyo/chuo/assembly）の head */
export const assemblyHead = (name: string, code: string): Head =>
  head(`${name}の議会｜風土記`, `${name}の議会で何が話されているかを、会議録から AI が論点に束ねて見せます。論点ごとの発言の割合・取り上げた議員の数・議会での流れと、直近の傾向。`, `${ORIGIN}${jurisdictionPath(code)}/assembly`)

/** 自治体の入口（/tokyo/shinagawa）の head。入口はまちの頭と問いのフィードで、予算・決算・事業・財政はそこから開く */
export const questionsHead = (d: PageData): Head =>
  head(`${d.name}のいま｜風土記`, `借金は多い？貯金はなぜ使わない？${d.name}のお金について気になる問いに、予算書・決算書の数字で答えます。答えからそのまま AI に続けて聞けます。`, `${ORIGIN}${jurisdictionPath(d.code)}`)

/** sitemap。入口・紹介・API の home・まち比べ（/compare と問いの頁。頁は apps/samples が出す）と、財政（/tokyo/shinagawa/finance）と各年度のタブの頁（/tokyo/shinagawa/2026/projects）を載せる。自治体の頁そのもの（/tokyo/shinagawa）は入口（まちの頭と問いのフィード）。years は頁で選べる年度（新しい順） */
export const sitemapXml = (entries: CatalogEntry[], yearsOf: (e: CatalogEntry) => number[] = (e) => [...e.settlementYears].sort((a, b) => b - a)) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/about</loc></url><url><loc>${ORIGIN}/api</loc></url><url><loc>${ORIGIN}/compare</loc></url>${QUESTIONS.map((q) => `<url><loc>${ORIGIN}/compare/${q.slug}</loc></url>`).join('')}${entries
    .filter((e) => e.settlementYears.length > 0)
    .flatMap((e) => {
      const base = jurisdictionPath(e.code)
      const years = yearsOf(e)
      // 財政と、年度ごとのタブの頁（予算・決算・事業）
      return [base, `${base}/${FINANCE_SLUG}`, ...years.flatMap((y) => {
        const page = `${base}/${y}`
        return [`${page}/${TAB_SLUGS.projects}`, ...(e.initialYears.includes(y) ? [`${page}/${TAB_SLUGS.money}`] : []), ...(e.settlementYears.includes(y) ? [`${page}/${TAB_SLUGS.settled}`] : [])]
      })]
    })
    .map((path) => `<url><loc>${ORIGIN}${path}</loc></url>`)
    .join('')}</urlset>\n`
