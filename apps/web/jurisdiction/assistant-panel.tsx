// 自治体の頁の入口に置く、AI に聞く面。消したアシスタントの頁（/assistant）の形（問い・打っては消す入力・例のカード）を、行政の使い方を確かめる問いに寄せて戻したもの。
// 送ると頁の下の会話（AskDock の drawer）で会話を始め、答えの中に表や図（show_ の tool）を描く
import * as React from 'react'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { BankIcon, CoinsIcon, ScalesIcon, TrendUpIcon } from '@phosphor-icons/react'
import { StartForm } from '../chat/start-form'
import type { StoredSession } from '../chat/store'
import { Title } from '@/components/ui/title'
import { AskInput } from './ask-input'
import type { Field } from './app/data'
import type { ListQuery } from './app/api'
import type { LocalFinance } from './types'

/** 入力欄に打っては消して見せる問いの例。まちは頁の文脈で AI に渡すので、問いには書かない */
const TYPED = ['新しく始めた事業で一番大きいのは？', 'やめた事業は？', '予算より多く使った事業は？']
const TYPE_MS = 90
const ERASE_MS = 35
const HOLD_MS = 1800

/** 例を1字ずつ打ち、少し止めてから1字ずつ消し、次の例へ移る。動きを減らす設定では最初の例を出したままにする */
function useTypedPlaceholder(examples: string[]) {
  const [text, setText] = React.useState(examples[0] ?? '')
  React.useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let i = 0
    let n = 0
    let erasing = false
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const target = examples[i % examples.length] ?? ''
      if (!erasing) {
        n += 1
        if (n >= target.length) erasing = true
        setText(target.slice(0, n))
        timer = setTimeout(tick, erasing ? HOLD_MS : TYPE_MS)
        return
      }
      n -= 1
      setText(target.slice(0, n))
      if (n <= 0) {
        erasing = false
        i += 1
      }
      timer = setTimeout(tick, n <= 0 ? 400 : ERASE_MS)
    }
    setText('')
    timer = setTimeout(tick, 400)
    return () => clearTimeout(timer)
  }, [examples])
  return text
}

/** 語をチップにして下見を出すのに使う、開いた年度の分野と財政の指標 */
export type AskLookup = {
  fields: Field[]
  total: number
  /** 分野の金額の年度と資料（R8年度予算） */
  amountLabel: string
  finance: LocalFinance[]
  fieldQuery: (field: string) => ListQuery
  fieldHref: (field: string) => string
  financeHref: string
}

export function AssistantPanel({ sitekey, context, onStart, lookup }: {
  sitekey: string
  /** 無ければ語をチップにしない、ふつうの入力欄にする */
  lookup?: AskLookup
  /** 送るときに読む、見ている頁の説明（AskDock と同じもの） */
  context: () => string | undefined
  /** 始めた会話を頁の下の会話で開く */
  onStart: (id: string, session: StoredSession) => void
}) {
  // 札の見出しは問いそのもの、中身は答えの見本（このまちの数字ではなく、どう答えるかの例）。下を薄くして、押すと続きが読めると見せる
  const examples = [
    { icon: <CoinsIcon />, question: '予算を使い切れなかった事業は？', sample: '決算書の予算額と支出済額を事業ごとに突き合わせて、使い残しの大きい順に並べます。差が出た理由は、事業評価シートに書いてあればそのまま引き、書いていなければ「資料からはわからない」と答えます。' },
    { icon: <TrendUpIcon />, question: 'ここ数年で急に増えた事業は？', sample: '同じ事業を年度をまたいで追いかけ、増えた額と増えた率の両方で並べます。新しく始まった事業と、前からある事業が膨らんだものは分けて見せます。' },
    { icon: <ScalesIcon />, question: '成果が出ていないのに予算が増えた事業は？', sample: '事業評価シートの指標の達成度と、次の年度の予算を並べて見ます。達成度が低いのに予算が増えた事業を挙げ、シートに書かれた今後の方針もあわせて示します。' },
    { icon: <BankIcon />, question: '借金は多い？貯金はある？', sample: '地方債の残高と基金の残高を住民1人あたりにして、規模の近いまちと比べます。将来負担比率や実質公債費比率が、国の基準からどれだけ離れているかも見ます。' },
  ]
  const placeholder = useTypedPlaceholder(TYPED)
  // 打った語の下見を出している間は、例の問いを隠す（下見と並ぶと入力欄の下が混む）
  const [previewing, setPreviewing] = React.useState(false)
  return (
    <section aria-labelledby="assistant-title" className="mx-auto flex w-full max-w-3xl flex-col items-center py-10">
      <Title size="h1" as="h2" id="assistant-title" className="mb-8 text-center">
        気になる使い方を見つけよう
      </Title>
      <div className="w-full">
        <StartForm
          sitekey={sitekey}
          placeholder={placeholder}
          context={context}
          onStart={onStart}
          composer={lookup ? (p) => <AskInput {...lookup} {...p} placeholder={placeholder} onPreview={setPreviewing} /> : undefined}
          after={(start, pending) => previewing ? null : (
            <ul className="mt-6 flex flex-col gap-3">
              {examples.map((e) => (
                <li key={e.question}>
                  <Card interactive render={<button type="button" disabled={pending} onClick={() => void start(e.question)} />} className="w-full">
                    <CardContent className="flex flex-col gap-2">
                      <CardTitle as="span" className="flex items-start gap-2 [&_svg]:mt-1 [&_svg]:size-5 [&_svg]:shrink-0 [&_svg]:text-primary">
                        {e.icon}
                        {e.question}
                      </CardTitle>
                      <span aria-hidden="true" className="q-fade block max-h-20 overflow-hidden text-base leading-relaxed text-muted-foreground">{e.sample}</span>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        />
        <noscript>AI に聞くには JavaScript を有効にしてください。</noscript>
      </div>
    </section>
  )
}
