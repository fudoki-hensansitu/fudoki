// 自治体の頁の入口に置く、AI に聞く面。消したアシスタントの頁（/assistant）の形（マーク・問い・打っては消す入力・例のカード）を、そのまちに絞って戻したもの。
// 送ると頁の下の会話（AskDock の drawer）で会話を始め、答えの中に表や図（show_ の tool）を描く
import * as React from 'react'
import { BankIcon, ChartBarIcon, ListNumbersIcon, ScalesIcon } from '@phosphor-icons/react'
import { Mark } from '../nav/brand'
import { StartForm } from '../chat/start-form'
import type { StoredSession } from '../chat/store'
import { Title } from '@/components/ui/title'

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

export function AssistantPanel({ name, sitekey, context, onStart }: {
  name: string
  sitekey: string
  /** 送るときに読む、見ている頁の説明（AskDock と同じもの） */
  context: () => string | undefined
  /** 始めた会話を頁の下の会話で開く */
  onStart: (id: string, session: StoredSession) => void
}) {
  const typed = React.useMemo(() => [
    `${name}で一番お金のかかる事業は？`,
    `${name}の歳出は前の年からどう変わった？`,
    `${name}は子育てにいくら使っている？`,
    `${name}の借金と貯金はどれくらい？`,
  ], [name])
  const examples = [
    { title: '何に使っているか', icon: <ChartBarIcon />, question: `${name}は何にいくら使っている？` },
    { title: 'お金のかかる事業', icon: <ListNumbersIcon />, question: `${name}でお金のかかる事業を教えて` },
    { title: '借金と貯金', icon: <BankIcon />, question: `${name}の借金と貯金は？` },
    { title: '前の年と比べる', icon: <ScalesIcon />, question: `${name}の歳出を前の年と比べて` },
  ]
  const placeholder = useTypedPlaceholder(typed)
  return (
    <section aria-labelledby="assistant-title" className="mx-auto flex w-full max-w-3xl flex-col items-center py-10">
      <div className="flex size-20 items-center justify-center rounded-full bg-accent">
        <Mark className="size-10 text-primary" />
      </div>
      <Title size="h1" as="h2" id="assistant-title" className="mt-6 mb-8 text-center">
        {name}の何が知りたいですか？
      </Title>
      <div className="w-full">
        <StartForm
          sitekey={sitekey}
          placeholder={placeholder}
          context={context}
          onStart={onStart}
          after={(start, pending) => (
            <ul className="mt-6 grid gap-3 sm:grid-cols-2 sm:gap-4">
              {examples.map((e) => (
                <li key={e.title}>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => void start(e.question)}
                    className="flex h-full w-full flex-col gap-2 rounded-[var(--radius-card)] border bg-background p-4 text-left transition-colors hover:border-primary hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50 sm:p-5"
                  >
                    <span className="flex items-center gap-2 text-base font-medium [&_svg]:size-5 [&_svg]:text-muted-foreground">
                      {e.icon}
                      {e.title}
                    </span>
                    <span className="text-base leading-relaxed text-muted-foreground">「{e.question}」</span>
                  </button>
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
