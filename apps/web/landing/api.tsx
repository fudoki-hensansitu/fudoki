// fudoki API プラットフォームの home（/api）。読み手は AI エージェントと、エージェントをつくる人（2026-12-08 yuito「fudoki.dev/api 直下に LP も」「https://monid.ai/ みたいなhomeページが良いね」「文言とかもmonid っぽい感じにして欲しかった」）。
// アプリ（風土記、/about）と同じ記録を、配る側の名前で別の入口として見せる。
// 組みも文言も monid.ai の home に倣う: 稼働中の札と一行の約束、「エージェントにこれを渡すだけ」、記録の札の一覧、tool を自分で選ぶ3つの段、
// 決め台詞と3つの数字、つなぎ方3つ、呼びかけ、よくある質問、オープンソースへの誘い。短い言い切りで、エージェントを主語にする。
// 書くのは docs.fudoki.dev と apps/api にあることだけ。件数など時点で変わる数字と、まだ無い料金の仕組みは書かない
import * as React from 'react'
import { ArrowRightIcon, BracketsCurlyIcon, ChatTextIcon, CheckIcon, CopyIcon, GithubLogoIcon, PlugsConnectedIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { Link } from '../nav/link'
import { Title } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { Footer } from '../nav/footer'

const DOCS = 'https://docs.fudoki.dev'
const MCP_URL = 'https://api.fudoki.dev/mcp'
const GITHUB = 'https://github.com/fudoki-hensansitu/fudoki'
/** エージェントのチャットにそのまま渡す一言。monid の「set up https://monid.ai/SKILL.md」に当たる */
const HANDOFF = `${MCP_URL} を MCP サーバーとして追加して`

const fillButton = 'inline-flex items-center gap-2 rounded-full bg-brand-fill px-6 py-3 text-base font-medium text-brand-fill-foreground transition-colors duration-150 hover:bg-brand-fill-hover motion-reduce:transition-none'
const textLink = 'inline-flex items-center gap-1 text-base font-medium text-primary underline-offset-4 hover:underline'

/** 写せる1行。押すと中身をクリップボードに写し、少しの間だけ印を変える。写せない環境では中身を選んだ状態にして、手で写すよう伝える */
function CopyLine({ text, prompt, wrap, className }: { text: string; prompt?: string; wrap?: boolean; className?: string }) {
  const [state, setState] = React.useState<'idle' | 'copied' | 'failed'>('idle')
  const codeRef = React.useRef<HTMLElement>(null)
  const copy = () => {
    const done = () => {
      setState('copied')
      setTimeout(() => setState('idle'), 1500)
    }
    const fail = () => {
      const code = codeRef.current
      if (code) window.getSelection()?.selectAllChildren(code)
      setState('failed')
    }
    if (!navigator.clipboard) return fail()
    navigator.clipboard.writeText(text).then(done, fail)
  }
  const label = state === 'copied' ? '写しました' : state === 'failed' ? '写せませんでした' : '写す'
  return (
    <div className={className}>
      <div className="flex items-center gap-3 rounded-2xl bg-background py-2 pr-2 pl-4 text-left text-foreground shadow-(--shadow-pill)">
        {prompt && (
          <span className="shrink-0 font-mono text-sm text-muted-foreground" aria-hidden="true">
            {prompt}
          </span>
        )}
        {/* 文の1行は折り返して全部見せ、コマンドは1行のまま横に送る（送れるようにキーボードでも触れる） */}
        {wrap ? (
          <code ref={codeRef} className="min-w-0 flex-1 font-mono text-sm break-all">
            {text}
          </code>
        ) : (
          <code ref={codeRef} tabIndex={0} className="min-w-0 flex-1 overflow-x-auto font-mono text-sm whitespace-nowrap">
            {text}
          </code>
        )}
        <button type="button" onClick={copy} className="grid size-10 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors duration-150 hover:bg-card hover:text-foreground motion-reduce:transition-none" aria-label={label}>
          {state === 'copied' ? <CheckIcon className="size-5 text-primary" aria-hidden="true" /> : state === 'failed' ? <WarningCircleIcon className="size-5" aria-hidden="true" /> : <CopyIcon className="size-5" aria-hidden="true" />}
        </button>
      </div>
      {/* 失敗は目でも読めるよう行の下に出す（色は置かれた面の文字色のまま）。成功は印が変わるだけなので読み上げに回す */}
      <p role="status" className={state === 'failed' ? 'mt-2 text-sm' : 'sr-only'}>
        {state === 'copied' ? '写しました' : state === 'failed' ? '写せませんでした。選んだ文字を手で写してください' : ''}
      </p>
    </div>
  )
}

/** 配っている記録。monid の道具の札に当たる。名前と、何が入っているかの一言 */
const RECORDS = [
  { name: '歳出', note: '款・項・目' },
  { name: '内訳', note: '事業・節' },
  { name: '歳入', note: '款・項・目・節' },
  { name: '事業', note: '年度をまたいで' },
  { name: '事業評価', note: '評価シート・指標' },
  { name: '会議録', note: '本会議・委員会' },
  { name: '議員', note: '会議録から' },
  { name: '自治体', note: '名前・コード' },
] as const

/** tool を選んで答えるまでの3つの段。tool の名前は apps/api の MCP の tool のまま */
const STEPS = [
  { title: '探す', tool: 'list_jurisdictions()', value: '6桁のコード', note: 'まちの名前を、どの tool も使うコードに' },
  { title: '引く', tool: 'search_expenditure_subjects()', value: '金額の大きい順', note: 'どのまちも同じ問い合わせ' },
  { title: '添える', tool: 'get_expenditure_line()', value: '資料の頁', note: '金額が印字された頁まで' },
] as const

/** 決め台詞の下の3つの数字。monid の「4300+ / on-demand / 1 balance」に当たる */
const STATS = [
  { value: '全国', note: '同じ形で、同じ問い合わせ' },
  { value: '頁まで', note: 'どの行も出典の資料を指す' },
  { value: '読むだけ', note: 'tool はすべて読み取り専用' },
] as const

/** つなぎ方。monid の「Skill / MCP / CLI」に当たる */
const WAYS = [
  { icon: ChatTextIcon, title: 'ひとこと', body: 'Claude Code・Codex・Cursor のチャットに1行。', line: HANDOFF, href: DOCS },
  { icon: PlugsConnectedIcon, title: 'MCP', body: 'リモートの MCP サーバーを追加。', line: MCP_URL, href: `${DOCS}/mcp` },
  { icon: BracketsCurlyIcon, title: 'REST', body: 'ターミナルから、そのまま。', line: 'curl https://api.fudoki.dev/v1/jurisdictions', prompt: '$', href: `${DOCS}/rest` },
] as const

const FAQ: [string, React.ReactNode][] = [
  ['API key は要りますか？', '要りません。登録もなしで、MCP の URL を足せば今すぐ使えます。'],
  [
    '料金は？',
    <>
      無料です。製品やサービスに組み込むなど商用で使うときは、<a href={`${DOCS}/terms`}>利用規約</a>の条件に従ってください。
    </>,
  ],
  ['どのまちが入っていますか？', '収録は順に広げています。エージェントに「収録している自治体は？」と聞けば、自治体と年度を答えます。'],
  [
    'どのエージェントで使えますか？',
    <>
      リモートの MCP を話せるものなら。ChatGPT・Claude・Codex・Claude Code・Cursor は<a href={DOCS}>手順</a>があります。
    </>,
  ],
  ['上限は？', 'リクエストの body は 16 KiB まで、歳出の検索の年度は 5 年以内です。提供を止めているあいだは 503 を返します。'],
  [
    '風土記のアプリとは何が違いますか？',
    <>
      記録は同じです。人が読むのが<Link href="/about">アプリの風土記</Link>、エージェントが使うのが fudoki API プラットフォームです。
    </>,
  ],
]

export function ApiHome() {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-6xl flex-col px-4 pt-4 pb-28 sm:px-8 sm:pt-8 md:pb-10">
      {/* 冒頭: 稼働中の札・一行の約束・「エージェントにこれを渡すだけ」 */}
      <header className="rounded-3xl bg-brand px-6 py-16 text-center text-brand-foreground sm:py-24">
        <span className="inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium">
          <span className="size-2 rounded-full bg-kincha" aria-hidden="true" />
          稼働中 · fudoki API プラットフォーム
        </span>
        <Title size="display" as="h1" className="mt-8 leading-tight">
          あなたのエージェントを、
          <br />
          全国のまちの記録に。
        </Title>
        <div className="mx-auto mt-10 max-w-xl">
          <p className="text-base font-medium">これをエージェントに渡すだけ！</p>
          <CopyLine text={HANDOFF} wrap className="mt-3" />
          {/* 一言で済むのは MCP を自分で足せるエージェントだけ。アプリは設定から足すので手順へ送る */}
          <p className="mt-3 text-sm">
            Claude Code・Codex・Cursor なら、あとはおまかせ。ChatGPT・Claude のアプリは
            <a href={DOCS} target="_blank" rel="noopener" className="underline underline-offset-4">
              設定から
            </a>
            。
          </p>
        </div>
      </header>

      {/* 記録の札 */}
      <section className="mt-28 sm:mt-40" aria-labelledby="records-h">
        <Title size="h1" as="h2" id="records-h" className="text-center">
          予算書も会議録も、tool になった。
        </Title>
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
          <a href={`${DOCS}/mcp`} target="_blank" rel="noopener" className={textLink}>
            すべての tool を見る
            <ArrowRightIcon className="size-4" aria-hidden="true" />
          </a>
        </p>
      </section>

      {/* tool を自分で選ぶ */}
      <section className="mt-28 sm:mt-40" aria-labelledby="steps-h">
        <Title size="h1" as="h2" id="steps-h" className="text-center">
          聞くだけ。tool は、エージェントが選ぶ。
        </Title>
        <ol className="mt-10 grid gap-4 md:grid-cols-3">
          {STEPS.map(({ title, tool, value, note }) => (
            <li key={tool} className="flex flex-col rounded-3xl bg-card p-6">
              <Title size="h3" as="h3">
                {title}
              </Title>
              <code className="mt-4 block overflow-x-auto rounded-2xl bg-background px-4 py-3 font-mono text-sm whitespace-nowrap">{tool}</code>
              <Title size="h2" as="p" className="mt-6">
                {value}
              </Title>
              <p className="mt-1 text-sm text-muted-foreground">{note}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 決め台詞と3つの数字。暗い帯に置く */}
      <section className="mt-28 rounded-3xl bg-night px-6 py-16 text-center text-night-foreground sm:mt-40 sm:px-12 sm:py-24" aria-labelledby="pdf-h">
        <Title size="h1" as="h2" id="pdf-h">
          PDF を読ませるのは、やめました。
        </Title>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed">エージェントが受け取るのは、出典つきの JSON だけ。</p>
        <ul className="mx-auto mt-12 grid max-w-4xl gap-8 md:grid-cols-3">
          {STATS.map(({ value, note }) => (
            <li key={value}>
              <Title size="display" as="p">
                {value}
              </Title>
              <p className="about-night-dim mt-3 text-sm">{note}</p>
            </li>
          ))}
        </ul>
      </section>

      {/* つなぎ方 */}
      <section className="mt-28 sm:mt-40" aria-labelledby="ways-h">
        <Title size="h1" as="h2" id="ways-h" className="text-center">
          つなぎ方は3つ。
        </Title>
        <p className="mx-auto mt-4 max-w-2xl text-center text-base leading-relaxed text-muted-foreground">同じ記録を、エージェントの話せる形で。</p>
        <ul className="mt-10 grid gap-4 md:grid-cols-3">
          {WAYS.map((w) => (
            <li key={w.title} className="flex flex-col rounded-3xl bg-card p-6">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-background text-primary">
                <w.icon className="size-5" aria-hidden="true" />
              </span>
              <Title size="h3" as="h3" className="mt-4">
                {w.title}
              </Title>
              <p className="mt-1 text-base text-muted-foreground">{w.body}</p>
              <div className="mt-6 md:mt-auto md:pt-6">
                <CopyLine text={w.line} prompt={'prompt' in w ? w.prompt : undefined} wrap={w.line === HANDOFF} />
                <a href={w.href} target="_blank" rel="noopener" className={cn(textLink, 'mt-4')}>
                  手順
                  <ArrowRightIcon className="size-4" aria-hidden="true" />
                </a>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 呼びかけ */}
      <section className="mt-28 rounded-3xl bg-brand px-6 py-20 text-center text-brand-foreground sm:mt-40 sm:py-28" aria-labelledby="cta-h">
        <Title size="h1" as="h2" id="cta-h">
          まちのことは、エージェントに調べさせよう。
        </Title>
        <p className="mt-4 text-base">登録なし・API key なし・無料ではじめる。</p>
        <CopyLine text={HANDOFF} wrap className="mx-auto mt-8 max-w-xl" />
        <a className={cn(fillButton, 'mt-8')} href={DOCS} target="_blank" rel="noopener">
          はじめる
          <ArrowRightIcon className="size-4" aria-hidden="true" />
        </a>
      </section>

      {/* よくある質問 */}
      <section className="mt-28 grid gap-6 sm:mt-40 md:grid-cols-5 md:gap-10" aria-labelledby="faq-h">
        <Title size="h1" as="h2" id="faq-h" className="md:col-span-2">
          よくある質問。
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
              <p className="mt-3 text-base leading-relaxed text-muted-foreground [&_a]:text-primary [&_a]:underline">{a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* オープンソースへの誘い。monid の「Become a tool provider.」に当たる */}
      <section className="mt-28 rounded-3xl bg-card px-6 py-16 text-center sm:mt-40 sm:py-20" aria-labelledby="oss-h">
        <Title size="h1" as="h2" id="oss-h">
          あなたのまちも、tool に。
        </Title>
        <p className="mx-auto mt-4 max-w-xl text-base leading-relaxed text-muted-foreground">風土記はオープンソースです。まちの資料の読み方を足せば、すべてのエージェントがそのまちを引けるようになります。</p>
        <a href={GITHUB} target="_blank" rel="noopener" className={cn(textLink, 'mt-6')}>
          <GithubLogoIcon className="size-5" aria-hidden="true" />
          GitHub で参加する
          <ArrowRightIcon className="size-4" aria-hidden="true" />
        </a>
        <p className="mx-auto mt-12 max-w-xl text-base leading-relaxed text-muted-foreground">fudoki API プラットフォームは、エージェントを全国のまちの記録につなぎます。接続はひとつ。予算も事業も議会も、その場で引けます。</p>
      </section>

      <Footer />
    </main>
  )
}
