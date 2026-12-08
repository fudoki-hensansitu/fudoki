// fudoki API プラットフォームの home（/api）。読み手は AI エージェントと、AI をつくる人（2026-12-08 yuito「fudoki.dev/api 直下に LP も」「https://monid.ai/ みたいなhomeページが良いね」）。
// アプリ（風土記、/about）と同じ記録を、配る側の名前で別の入口として見せる。合言葉は「次の読み手は、AI。」（home の Wiki）。
// 組み方は monid.ai に倣う: 見出しの下に「AI にこれを渡すだけ」の1行、配っている記録の一覧、AI が tool を選んで答える3つの段、PDF との比べ、つなぎ方3つ、呼びかけ、よくある質問。
// 書くのは docs.fudoki.dev と apps/api にあることだけ。件数など時点で変わる数字と、まだ無い料金の仕組みは書かない
import * as React from 'react'
import { ArrowRightIcon, ArrowSquareOutIcon, BracketsCurlyIcon, CheckCircleIcon, CheckIcon, CopyIcon, PlugsConnectedIcon, TerminalWindowIcon, XCircleIcon } from '@phosphor-icons/react'
import { Link } from '../nav/link'
import { Title } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { Footer } from '../nav/footer'

const DOCS = 'https://docs.fudoki.dev'
const MCP_URL = 'https://api.fudoki.dev/mcp'

const fillButton = 'inline-flex items-center gap-2 rounded-full bg-brand-fill px-6 py-3 text-base font-medium text-brand-fill-foreground transition-colors duration-150 hover:bg-brand-fill-hover motion-reduce:transition-none'
const textLink = 'inline-flex items-center gap-1 text-base font-medium text-primary underline-offset-4 hover:underline'

/** 写せる1行。押すと中身をクリップボードに写し、少しの間だけ印を変える */
function CopyLine({ text, prompt, className }: { text: string; prompt?: string; className?: string }) {
  const [copied, setCopied] = React.useState(false)
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }
  return (
    <div className={cn('flex items-center gap-3 rounded-2xl bg-background py-2 pr-2 pl-4 text-left text-foreground shadow-(--shadow-pill)', className)}>
      {prompt && (
        <span className="shrink-0 font-mono text-sm text-muted-foreground" aria-hidden="true">
          {prompt}
        </span>
      )}
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-sm whitespace-nowrap">{text}</code>
      <button type="button" onClick={copy} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-card hover:text-foreground motion-reduce:transition-none" aria-label={copied ? '写しました' : '写す'}>
        {copied ? <CheckIcon className="size-5 text-primary" aria-hidden="true" /> : <CopyIcon className="size-5" aria-hidden="true" />}
      </button>
    </div>
  )
}

/** 配っている記録。monid の道具の一覧に当たる札。名前と、何が入っているかの一言 */
const RECORDS = [
  { name: '歳出', note: '款・項・目' },
  { name: '内訳', note: '事業・節・所管課' },
  { name: '歳入', note: '款・項・目と節' },
  { name: '事業', note: '年度をまたいでつなぐ' },
  { name: '事業評価', note: '評価シートと指標' },
  { name: '会議録', note: '会議と発言を印字のまま' },
  { name: '議員', note: '会議録に名前が出た人' },
  { name: '自治体', note: 'コードと収録の範囲' },
] as const

/** AI が答えるまでの3つの段。tool の名前は apps/api の MCP の tool のまま */
const STEPS = [
  { tool: 'list_jurisdictions', title: 'まちを探す', body: '名前から 6 桁の自治体コードと、収録している年度・資料を引きます。' },
  { tool: 'search_expenditure_subjects', title: '絞って並べる', body: '年度・分野・段で絞り、金額の大きい順に。自治体をまたいでも同じ問い合わせです。' },
  { tool: 'get_expenditure_line', title: '出典まで辿る', body: '内訳を事業・節まで降り、金額が印字された資料の頁を添えて答えます。' },
] as const

/** 予算書の PDF を AI に読ませるときと、風土記を呼ぶときの比べ。左が風土記 */
const COMPARE: [string, string][] = [
  ['款・項・目・事業・節が JSON の行で返る', '崩れた表を読むところから始まる'],
  ['どのまちも同じ形で、同じ問い合わせが通る', 'まちごとに書式が違う'],
  ['行ごとに出典の資料と頁を持つ', 'どこに書いてあったか、AI もうろ覚え'],
  ['資料の中で重ねて印字された合計どうしを照らしてある', '読み違いに誰も気づけない'],
  ['分類などの風土記の判断は、出典と分けて書いてある', '推測と原文が混ざる'],
]

/** つなぎ方。docs.fudoki.dev の手順と同じ1行 */
const WAYS = [
  { icon: PlugsConnectedIcon, title: 'MCP', body: 'ChatGPT・Claude・Codex・Cursor などに、URL を1つ登録します。tool はすべて読み取りだけです。', line: MCP_URL, href: `${DOCS}/mcp` },
  { icon: TerminalWindowIcon, title: 'Claude Code', body: 'コマンド1行で。plugin で入れると、歳出を比べるときの手順（skill）も付きます。', line: `claude mcp add --transport http fudoki ${MCP_URL}`, prompt: '$', href: `${DOCS}/claude-code` },
  { icon: BracketsCurlyIcon, title: 'REST API', body: 'JSON で問い合わせます。OpenAPI があり、ブラウザからも呼べます。', line: 'curl https://api.fudoki.dev/v1/jurisdictions', prompt: '$', href: `${DOCS}/rest` },
] as const

const FAQ: [string, React.ReactNode][] = [
  [
    'お金や登録は要りますか',
    <>
      要りません。登録も API key も無しで、誰でも無料で使えます。製品やサービスに組み込むなど商用で使うときは、<a href={`${DOCS}/terms`}>利用規約</a>の条件に従ってください。
    </>,
  ],
  ['どのまちが入っていますか', <>収録は順に広げています。AI に「収録している自治体は？」と聞くか、<code>GET /v1/jurisdictions</code> で、自治体と年度が分かります。</>],
  ['上限はありますか', 'リクエストの body は 16 KiB まで、歳出の検索の年度は 5 年以内です。提供を止めているあいだは 503 を返します。'],
  ['AI はどうやってここを見つけますか', <>OpenAPI（<code>api.fudoki.dev/openapi.json</code>）、API Catalog（<code>/.well-known/api-catalog</code>）、MCP の Server Card を置いています。fudoki.dev の頁は、Markdown を求められれば Markdown で返します。</>],
  [
    '風土記のアプリとは何が違いますか',
    <>
      同じ記録です。住んでいる人が読むのが<Link href="/about">アプリの風土記</Link>、AI と開発者が使うのが fudoki API プラットフォームです。
    </>,
  ],
]

export function ApiHome() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-6xl flex-col px-4 pt-4 pb-28 sm:px-8 sm:pt-8 md:pb-10">
      {/* 冒頭: 緑の面に名前・合言葉・「AI にこれを渡すだけ」の1行 */}
      <header className="rounded-3xl bg-brand px-6 py-16 text-center text-brand-foreground sm:py-24">
        <span className="inline-block rounded-full border px-3 py-1 text-xs font-medium">fudoki API プラットフォーム</span>
        <Title size="display" as="h1" className="mt-8 leading-tight">
          次の読み手は、AI。
        </Title>
        <p className="mx-auto mt-6 max-w-xl text-base leading-relaxed">まちの予算・決算・事業・議会の記録を、全国同じ形・出典つきで。AI エージェントがそのまま読める形で配っています。</p>
        <div className="mx-auto mt-10 max-w-xl">
          <p className="text-sm">あなたの AI に、この URL を渡すだけ。</p>
          <CopyLine text={MCP_URL} className="mt-3" />
          <p className="mt-3 text-sm">あとは AI が記録を引いて、出典つきで答えます。</p>
        </div>
        <a className={cn(fillButton, 'mt-10')} href={DOCS} target="_blank" rel="noopener">
          AI につなぐ
          <ArrowRightIcon className="size-4" aria-hidden="true" />
        </a>
        <p className="mt-4 text-sm">登録なし・API key なし・無料</p>
      </header>

      {/* 配っている記録 */}
      <section className="mt-28 sm:mt-40" aria-labelledby="records-h">
        <Title size="h1" as="h2" id="records-h" className="text-center">
          役所の資料を、AI の道具に
        </Title>
        <p className="mx-auto mt-4 max-w-2xl text-center text-base leading-relaxed text-muted-foreground">予算書・決算書・事業評価・会議録。自治体ごとに形の違う資料を読み込み、全国同じ形の記録にしてあります。</p>
        <ul className="mt-10 grid grid-cols-2 gap-3 md:grid-cols-4">
          {RECORDS.map(({ name, note }) => (
            <li key={name} className="rounded-3xl bg-card p-5 sm:p-6">
              <Title size="h3" as="h3">
                {name}
              </Title>
              <p className="mt-1 text-sm text-muted-foreground">{note}</p>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-center">
          <a href={`${DOCS}/data`} target="_blank" rel="noopener" className={textLink}>
            データの読み方
            <ArrowSquareOutIcon className="size-4" aria-hidden="true" />
          </a>
        </p>
      </section>

      {/* AI が答えるまで */}
      <section className="mt-28 sm:mt-40" aria-labelledby="steps-h">
        <Title size="h1" as="h2" id="steps-h" className="text-center">
          聞くのは人。引くのは AI。
        </Title>
        <p className="mx-auto mt-4 max-w-2xl text-center text-base leading-relaxed text-muted-foreground">「中野区の子育ての事業、去年いくら使った？」と聞かれたら、どの tool をどう呼ぶかは AI が選びます。</p>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map(({ tool, title, body }, i) => (
            <li key={tool} className="flex flex-col rounded-3xl bg-card p-6">
              <span className="grid size-8 place-items-center rounded-full bg-primary text-sm font-medium text-primary-foreground">{i + 1}</span>
              <Title size="h3" as="h3" className="mt-4">
                {title}
              </Title>
              <p className="mt-2 text-base leading-relaxed text-muted-foreground">{body}</p>
              <code className="mt-6 block overflow-x-auto rounded-2xl bg-background px-4 py-3 font-mono text-sm whitespace-nowrap md:mt-auto">{tool}()</code>
            </li>
          ))}
        </ol>
      </section>

      {/* 予算書の PDF と比べる。暗い帯に置く */}
      <section className="mt-28 rounded-3xl bg-night px-4 py-16 text-night-foreground sm:mt-40 sm:px-12 sm:py-24" aria-labelledby="compare-h">
        <div className="mx-auto max-w-2xl text-center">
          <Title size="h1" as="h2" id="compare-h">
            予算書の PDF を、AI に読ませないで。
          </Title>
          <p className="mt-4 text-base leading-relaxed">数百頁の PDF は、AI にも重い。風土記が先に読んで、確かめておきました。AI が受け取るのは JSON です。</p>
        </div>
        <div className="about-night-line mx-auto mt-12 max-w-4xl overflow-hidden rounded-2xl border">
          <div className="about-night-line hidden grid-cols-2 border-b text-sm font-medium sm:grid">
            <p className="px-4 py-4 sm:px-6">fudoki API プラットフォーム</p>
            <p className="about-night-line border-l px-4 py-4 sm:px-6">PDF をそのまま読ませる</p>
          </div>
          <ul className="about-night-line divide-y">
            {COMPARE.map(([ours, theirs]) => (
              <li key={ours} className="about-night-line grid py-2 text-base sm:grid-cols-2 sm:py-0">
                <p className="flex items-start gap-3 px-4 py-2 sm:px-6 sm:py-4">
                  <CheckCircleIcon className="mt-1 size-5 shrink-0 text-kincha" aria-label="fudoki API プラットフォーム" />
                  {ours}
                </p>
                <p className="about-night-line about-night-dim flex items-start gap-3 px-4 py-2 sm:border-l sm:px-6 sm:py-4">
                  <XCircleIcon className="mt-1 size-5 shrink-0" aria-label="PDF をそのまま読ませる" />
                  {theirs}
                </p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* つなぎ方 */}
      <section className="mt-28 sm:mt-40" aria-labelledby="ways-h">
        <Title size="h1" as="h2" id="ways-h" className="text-center">
          つなぎ方は3つ。どれも1行。
        </Title>
        <ul className="mt-10 grid gap-4 md:grid-cols-3">
          {WAYS.map((w) => (
            <li key={w.title} className="flex flex-col rounded-3xl bg-card p-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-background text-primary">
                <w.icon className="size-5" aria-hidden="true" />
              </span>
              <Title size="h3" as="h3" className="mt-4">
                {w.title}
              </Title>
              <p className="mt-2 text-base leading-relaxed text-muted-foreground">{w.body}</p>
              <div className="mt-6 md:mt-auto md:pt-6">
                <CopyLine text={w.line} prompt={'prompt' in w ? w.prompt : undefined} />
                <a href={w.href} target="_blank" rel="noopener" className={cn(textLink, 'mt-4')}>
                  手順を見る
                  <ArrowSquareOutIcon className="size-4" aria-hidden="true" />
                </a>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 呼びかけ */}
      <section className="mt-28 rounded-3xl bg-brand px-6 py-20 text-center text-brand-foreground sm:mt-40 sm:py-28" aria-labelledby="cta-h">
        <Title size="h1" as="h2" id="cta-h">
          あなたの AI を、まちに詳しく。
        </Title>
        <CopyLine text={MCP_URL} className="mx-auto mt-8 max-w-xl" />
        <a className={cn(fillButton, 'mt-8')} href={DOCS} target="_blank" rel="noopener">
          ドキュメントを読む
          <ArrowRightIcon className="size-4" aria-hidden="true" />
        </a>
        <p className="mt-4 text-sm">登録なし・API key なし・無料</p>
      </section>

      {/* よくある質問 */}
      <section className="mt-28 grid gap-6 sm:mt-40 md:grid-cols-5 md:gap-10" aria-labelledby="faq-h">
        <Title size="h1" as="h2" id="faq-h" className="md:col-span-2">
          よくある質問
        </Title>
        <div className="divide-y border-y md:col-span-3">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-base font-medium [&::-webkit-details-marker]:hidden">
                {q}
                <span aria-hidden="true" className="text-muted-foreground transition-transform duration-200 group-open:rotate-45">
                  ＋
                </span>
              </summary>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline [&_code]:font-mono">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <Footer />
    </main>
  )
}
