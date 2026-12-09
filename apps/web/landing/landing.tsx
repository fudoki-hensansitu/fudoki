import { ArrowRightIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import { Title } from '@/components/ui/title'
import { Link } from '../nav/link'
import { Logo } from '../nav/brand'
import { FEEDBACK } from '../nav/feedback'
import { DOCS, START } from '../nav/links'
import { FALLING, LAST_PIECE, SCATTERED, WALL } from './blocks'

export interface LandingProps {
  towns: { code: string; name: string; prefecture: string; path: string }[]
}

const GITHUB = 'https://github.com/fudoki-hensansitu'
const WRAP = 'mx-auto w-full max-w-[1120px] px-6'
const PILL = 'h-11 rounded-full px-6 text-base'

const AIS = ['Claude', 'ChatGPT', 'Gemini', 'Grok']
const NODES = [
  ['議会', '会議録・発言'],
  ['予算', '当初・補正'],
  ['決算', '支出済額'],
  ['事業評価', '指標・方向性'],
] as const

function FallingBlocks() {
  return (
    <svg aria-hidden="true" viewBox="0 0 1280 900" preserveAspectRatio="xMidYMax slice" className="pointer-events-none absolute inset-0 size-full fill-primary opacity-8">
      {FALLING.map(([x, y, w, h, d], i) => (
        <rect key={i} className="fv-fall" x={x} y={y} width={w} height={h} rx={3} style={{ animationDelay: `${d}ms` }} />
      ))}
      {SCATTERED.map(([x, y, w, h, r], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={3} transform={`rotate(${r} ${x! + w! / 2} ${y! + h! / 2})`} />
      ))}
    </svg>
  )
}

function Creature() {
  const u = [
    ['fill-kincha', 49, 0, 14, 7],
    ['fill-primary', 49, 7, 14, 14],
    ['fill-primary', 14, 21, 84, 56],
    ['fill-primary', 0, 49, 14, 14],
    ['fill-primary', 98, 49, 14, 14],
    ['fill-primary-foreground', 35, 35, 7, 14],
    ['fill-primary-foreground', 70, 35, 7, 14],
    ['fill-primary', 28, 77, 14, 14],
    ['fill-primary', 70, 77, 14, 14],
  ] as const
  return (
    <svg aria-hidden="true" viewBox="0 0 112 91" className="h-20 w-auto">
      {u.map(([c, x, y, w, h], i) => (
        <rect key={i} className={c} x={x} y={y} width={w} height={h} />
      ))}
    </svg>
  )
}

function Flow() {
  return (
    <div className="flex flex-col items-center" role="img" aria-label="AI から風土記を通して、議会・予算・決算・事業評価のデータに繋がる">
      <ul className="mb-4 flex flex-wrap justify-center gap-2">
        {AIS.map((a) => (
          <li key={a} className="rounded-full border border-border bg-background px-3 py-1 text-sm text-muted-foreground">{a}</li>
        ))}
      </ul>
      <Creature />
      <span className="h-8 w-px bg-border" />
      <span className="rounded-full border-2 border-primary bg-background px-5 py-2">
        <Logo className="block h-7 w-auto text-primary" />
      </span>
      <span className="h-8 w-px bg-border" />
      <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-4">
        {NODES.map(([name, sub]) => (
          <div key={name} className="rounded-2xl border border-border bg-background px-3 py-3 text-center">
            <span className="block text-base font-medium">{name}</span>
            <span className="block text-xs text-muted-foreground">{sub}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <FallingBlocks />
      <div className={`${WRAP} relative flex flex-col items-center gap-8 pt-16 pb-20 text-center md:pt-24 md:pb-28`}>
        <p className="inline-flex items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground">
          <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
          ベータ版 · すべて無料
        </p>
        <Title size="hero">
          自治体のデータを
          <br />
          <span className="text-primary">AI</span> に繋ぐ。
        </Title>
        <div className="w-full max-w-2xl">
          <Flow />
        </div>
      </div>
    </section>
  )
}

function Sec({ id, title, sub, card, small, children }: { id?: string; title: React.ReactNode; sub?: React.ReactNode; card?: boolean; small?: boolean; children?: React.ReactNode }) {
  return (
    <section id={id} className={card ? 'border-t border-border bg-card' : 'border-t border-border'}>
      <div className={`${WRAP} flex flex-col items-center gap-6 py-16 text-center md:py-24`}>
        <Title size={small ? 'h1' : 'section'} as="h2">{title}</Title>
        {sub ? <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">{sub}</p> : null}
        {children}
      </div>
    </section>
  )
}

function Pdf({ file, pages, children }: { file: string; pages: string; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-background">
      <p className="px-3 pt-2 text-xs text-muted-foreground md:hidden">Before　自治体の資料</p>
      <div className="flex justify-between gap-2 border-b border-border bg-muted px-3 py-2 text-xs text-muted-foreground">
        <span className="truncate">{file}</span>
        <span className="shrink-0">{pages}</span>
      </div>
      <div className="space-y-2 px-4 py-4 text-xs leading-relaxed text-muted-foreground">{children}</div>
    </div>
  )
}

function Data({ source, children }: { source: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-border bg-background px-4 py-4 text-base">
      <p className="mb-2 text-xs text-muted-foreground md:hidden">After　構造化されたデータ</p>
      {children}
      <p className="mt-3 border-t border-border pt-3 text-xs text-muted-foreground">出典 → {source}</p>
    </div>
  )
}

const Arrow = () => <ArrowRightIcon aria-hidden="true" className="mx-auto size-6 rotate-90 text-primary md:rotate-0" />

function Pair({ label, before, after }: { label: string; before: React.ReactNode; after: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-center gap-4 py-6 md:grid-cols-[minmax(0,1fr)_2.5rem_minmax(0,1fr)]">
      <Title size="h3" as="h3" className="md:col-span-3">{label}</Title>
      {before}
      <Arrow />
      {after}
    </div>
  )
}

function Row({ k, v, wide }: { k: string; v: React.ReactNode; wide?: boolean }) {
  return (
    <div className="flex items-baseline gap-3 py-1">
      <span className="w-12 shrink-0 text-xs text-muted-foreground">{k}</span>
      <span className={wide ? 'min-w-0 flex-1' : 'min-w-0'}>{v}</span>
    </div>
  )
}

function Bar({ value }: { value: number }) {
  return (
    <span className="block h-2 flex-1 overflow-hidden rounded-full bg-muted">
      <span className="block h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
    </span>
  )
}

function BeforeAfter() {
  return (
    <Sec
      title={<>AI に PDF ではなく<br />整理されたデータを渡してください</>}
      sub="人にも読みづらい PDF は、AI も読み違えます。風土記は自治体の資料を項目ごとに整えて、出典つきで渡します。"
    >
      <div className="mt-6 hidden w-full gap-4 text-xs text-muted-foreground md:grid md:grid-cols-[minmax(0,1fr)_2.5rem_minmax(0,1fr)]">
        <span>Before　自治体の資料</span>
        <span />
        <span>After　構造化されたデータ</span>
      </div>
      <div className="w-full text-left">
      <Pair
        label="議会"
        before={
          <Pdf file="会議録_令和8年第3回定例会_10月20日.pdf" pages="5 / 38">
            <p>世田谷区議会 令和8年9月定例会 本会議</p>
            <p>○議長　以上で決算特別委員長の報告は終わりました。</p>
            <p>○議長　これより意見に入ります。意見の申出がありますので、発言を許します。なお、意見についての発言時間は、議事の都合により十分以内といたします。</p>
            <p>（発言が数百件、改行なしで続く）</p>
          </Pdf>
        }
        after={
          <Data source="会議録 10月20日-05号">
            <Row k="議会" v="世田谷区議会" />
            <Row k="会議" v="本会議" />
            <Row k="日付" v="2026-10-20" />
            <ol className="mt-3 space-y-1 border-t border-border pt-3">
              {[
                ['#1', '議長', '以上で決算特別委員長の報告は終わりました。'],
                ['#2', '議長', 'これより意見に入ります。'],
                ['#3', '議員', '発言ごとに1件、発言者つき'],
              ].map(([n, who, said]) => (
                <li key={n} className="flex gap-3">
                  <span className="text-xs text-muted-foreground">{n}</span>
                  <span className="shrink-0 text-muted-foreground">{who}</span>
                  <span className="min-w-0">{said}</span>
                </li>
              ))}
            </ol>
          </Data>
        }
      />
      <Pair
        label="予算・決算"
        before={
          <Pdf file="令和7年度_予算事項別明細書.pdf" pages="47 / 312">
            <p>品川区 令和7年度予算 事項別明細書 p.47</p>
            <p className="flex justify-between gap-2"><span>3 民生費 2 児童福祉費 3 子育て応援費</span><span>（千円）</span></p>
            <p className="flex justify-between gap-2"><span>子どもすこやか医療費助成事業【子育て応援課】</span><span>2,235,004</span></p>
            <p className="flex justify-between gap-2"><span>細かい行と注記が続く</span><span>…</span></p>
          </Pdf>
        }
        after={
          <Data source="令和7年度予算 事項別明細書 p.47">
            <p className="mb-2 flex gap-2 text-xs">
              <span className="rounded-full bg-primary px-2 py-1 text-primary-foreground">当初予算</span>
              <span className="rounded-full border border-border px-2 py-1 text-muted-foreground">補正後</span>
              <span className="rounded-full border border-border px-2 py-1 text-muted-foreground">決算</span>
            </p>
            <Row k="款" v="民生費" />
            <Row k="項" v="児童福祉費" />
            <Row k="目" v="子育て応援費" />
            <Row k="事業" v={<><span className="block">子どもすこやか医療費助成事業</span><span className="block font-semibold">22億3,500万円</span></>} />
            <Row k="所管" v="子育て応援課" />
          </Data>
        }
      />
      <Pair
        label="事業評価"
        before={
          <Pdf file="令和7年度_事務事業評価シート.pdf" pages="278 / 964">
            <p>品川区 事務事業評価シート p.278</p>
            <p className="grid grid-cols-2 gap-x-2"><span>事業名</span><span>居宅介護福祉用具費</span><span>予算</span><span>27,138</span><span>決算</span><span>24,060</span><span>方向性</span><span>継続する事業</span></p>
            <p>（枠と小さな字の表が 1,000 頁近く続く）</p>
          </Pdf>
        }
        after={
          <Data source="事務事業評価シート p.278">
            <p className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-medium">居宅介護福祉用具費</span>
              <span className="rounded-full bg-accent px-2 py-1 text-xs text-accent-foreground">継続する事業</span>
            </p>
            <Row wide k="予算" v={<span className="flex w-full max-w-56 items-center gap-3"><Bar value={100} /><span className="shrink-0">2,714万円</span></span>} />
            <Row wide k="決算" v={<span className="flex w-full max-w-56 items-center gap-3"><Bar value={89} /><span className="shrink-0">2,406万円</span></span>} />
            <p className="mt-2 text-xs text-muted-foreground">執行率 89%　所管 高齢者福祉課</p>
          </Data>
        }
      />
      </div>
    </Sec>
  )
}

function PriceAndCoverage({ towns }: LandingProps) {
  return (
    <Sec id="price" card title={<>サブスク不要<br />使った分だけ課金。</>} sub="※ 現在のベータ版期間中は、すべて無料です。">
      <span className="my-6 w-16 border-t border-border" aria-hidden="true" />
      <Title size="h1" as="h2" id="coverage">東京都を中心に拡大中。</Title>
      <p className="text-base leading-relaxed text-muted-foreground">リクエストをいただければ迅速に対応します。</p>
      <Button nativeButton={false} render={<a href={FEEDBACK} target="_blank" rel="noopener noreferrer" />} className={PILL}>
        地域をリクエストする
      </Button>
      {towns.length ? (
        <ul className="mt-4 flex max-w-3xl flex-wrap justify-center gap-2">
          {towns.map((t) => (
            <li key={t.code}>
              <Link href={t.path} className="inline-flex items-baseline gap-2 rounded-full border border-border bg-background px-4 py-2 text-sm text-foreground no-underline transition-colors hover:border-primary">
                {t.name}
                <span className="text-xs text-muted-foreground">{t.prefecture}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Sec>
  )
}

function Connect() {
  const ways = [
    ['MCP', 'Claude や ChatGPT に、MCP サーバーとして足す。', 'https://api.fudoki.dev/mcp'],
    ['REST', '自分のコードから、同じ記録を JSON で。', 'GET https://api.fudoki.dev/v1/jurisdictions'],
  ] as const
  return (
    <Sec id="connect" title="繋ぎ方は、2つ。">
      <div className="grid w-full max-w-4xl gap-4 text-left md:grid-cols-2">
        {ways.map(([name, sub, code]) => (
          <div key={name} className="min-w-0 rounded-2xl border border-border bg-card px-6 py-6">
            <Title size="h3" as="h3">{name}</Title>
            <p className="mt-2 text-base text-muted-foreground">{sub}</p>
            <code className="mt-4 block overflow-x-auto whitespace-nowrap rounded-lg bg-background px-3 py-2 font-mono text-sm">{code}</code>
          </div>
        ))}
      </div>
      <p className="text-base text-muted-foreground">うまく繋がらないときは、無料でお手伝いします。</p>
      <Button variant="outline" nativeButton={false} render={<a href="mailto:support@fudoki.dev" />} className={PILL}>
        相談する
      </Button>
    </Sec>
  )
}

function Apps() {
  const apps = [
    { name: '風土記 町の家計簿', sub: 'まちの予算と決算を、事業の単位まで見る。', href: '/towns' },
    { name: '風土記 地方議会', sub: '議会で何が話されたかを、論点ごとに読む。', href: '/towns' },
    { name: '風土記 選挙', sub: '候補者と公約を、同じ項目で比べる。' },
  ]
  return (
    <Sec id="apps" card small title="風土記のアプリ" sub="同じデータから作ったアプリを、誰でも使えるように公開しています。">
      <ul className="grid w-full gap-4 text-left md:grid-cols-3">
        {apps.map((a) => (
          <li key={a.name}>
            <Card interactive={!!a.href} render={a.href ? <Link href={a.href} /> : undefined} className="h-full px-4">
              <span className="flex aspect-video items-center justify-center rounded-lg bg-muted">
                <Logo className="h-6 w-auto text-primary" />
              </span>
              <CardTitle className="flex items-center gap-2">
                {a.name}
                {a.href ? null : <span className="rounded-full border border-border px-2 py-1 text-xs font-normal text-muted-foreground">準備中</span>}
              </CardTitle>
              <p className="text-base text-muted-foreground">{a.sub}</p>
              {a.href ? <span className="inline-flex items-center gap-1 text-sm text-primary">開く<ArrowRightIcon aria-hidden="true" className="size-4" /></span> : null}
            </Card>
          </li>
        ))}
      </ul>
    </Sec>
  )
}

function Wall() {
  const [lx, ly, lw, lh] = LAST_PIECE
  return (
    <svg aria-hidden="true" viewBox="-640 0 2560 282" preserveAspectRatio="xMidYMax slice" className="pointer-events-none absolute inset-x-0 bottom-0 h-72 w-full fill-primary">
      {WALL.map(([x, y, w, h, o], i) => (
        <rect key={i} x={x} y={y} width={w} height={h} rx={3} opacity={o} />
      ))}
      <rect x={lx} y={ly} width={lw} height={lh} rx={3} opacity={0.3} />
    </svg>
  )
}

function Cta() {
  return (
    <section id="start" className="relative overflow-hidden border-t border-border">
      <Wall />
      <div className={`${WRAP} relative flex flex-col items-center pt-28 pb-80 text-center`}>
        <Title size="section">AI とデータを繋ぎましょう</Title>
        <Button nativeButton={false} render={<a href={START} />} className={`mt-8 ${PILL}`}>
          はじめる
          <ArrowRightIcon aria-hidden="true" />
        </Button>
      </div>
    </section>
  )
}

function LandingFooter() {
  const links = [
    ['ドキュメント', DOCS],
    ['利用規約', `${DOCS}/terms`],
    ['プライバシーポリシー', `${DOCS}/privacy`],
    ['GitHub', GITHUB],
    ['お問い合わせ', 'mailto:support@fudoki.dev'],
  ] as const
  return (
    <footer className="border-t border-border">
      <div className={`${WRAP} flex flex-wrap items-center justify-between gap-6 py-10 text-sm text-muted-foreground`}>
        <span className="flex items-center gap-4">
          <Logo className="h-7.5 w-auto text-primary" />
          <span className="text-xs">© 2026 風土記</span>
        </span>
        <nav className="flex flex-wrap gap-x-6 gap-y-2" aria-label="フッター">
          {links.map(([label, href]) => (
            <a key={label} href={href} className="hover:text-foreground">{label}</a>
          ))}
        </nav>
      </div>
    </footer>
  )
}

export function Landing({ towns }: LandingProps) {
  return (
    <>
      <main>
        <Hero />
        <BeforeAfter />
        <PriceAndCoverage towns={towns} />
        <Connect />
        <Apps />
        <Cta />
      </main>
      <LandingFooter />
    </>
  )
}
