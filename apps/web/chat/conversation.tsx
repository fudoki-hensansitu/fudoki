// 会話の本体。履歴はブラウザだけが持ち、送るたびに web の Worker（/api/chat）へ渡す。
// 会話の画面（/s/:id）は頁全体を、自治体の個別ページは下から出す drawer の中を、scroller としてスクロールする。
// AI が tool を呼んだところは印だけを出す（表とグラフはまだ出さない）
import * as React from 'react'
import { useChat } from '@ai-sdk/react'
import { DefaultChatTransport, type DynamicToolUIPart, type UIMessage } from 'ai'
import { CheckIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { readSuggestions } from '../../../packages/fiscal/suggestions'
import { Bubble, BubbleContent } from '@/components/ui/bubble'
import { Button } from '@/components/ui/button'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker'
import { Message, MessageContent } from '@/components/ui/message'
import { Spinner } from '@/components/ui/spinner'
import { Composer } from './composer'
import { forServer, MAX_CONTEXT, splitContext } from './history'
import { Markdown } from './markdown'
import { saveSession, type StoredSession } from './store'

/** 送る前に会話（server の id・token）を用意する transport。用意を待つ間も送信の中断（止める）に従う */
class LazyChatTransport extends DefaultChatTransport<ChatMessage> {
  constructor(
    options: ConstructorParameters<typeof DefaultChatTransport<ChatMessage>>[0],
    private readonly ready: (signal?: AbortSignal) => Promise<void>,
  ) {
    super(options)
  }
  override async sendMessages(options: Parameters<DefaultChatTransport<ChatMessage>['sendMessages']>[0]) {
    await this.ready(options.abortSignal)
    return super.sendMessages(options)
  }
}

/** 入口の聞く欄と会話の画面の入力欄に付ける view-transition-name。頁全体の会話（/s/:id）にだけ付ける（drawer の会話は頁を移らない） */
export const ASK_COMPOSER = 'ask-composer'

/** 頁の端からこの距離以内なら、その側のフェードは出さない */
const FADE_EDGE_PX = 4
/** 下へ動かしてこの距離以内まで一番下に近づいたら、読み終えて追っていると見なす */
const NEAR_BOTTOM_PX = 120

/** follow・source は作り置きの答え（自治体の頁の「気になる」）にだけ付く。follow は答えのあとに出す続きの問い */
type Metadata = { context?: string; follow?: string[]; source?: string }
type ChatMessage = UIMessage<Metadata>

const TOOL_LABELS: Record<string, string> = {
  search_expenditure_subjects: '支出を検索',
  search_expenditure_details: '内訳を検索',
  get_expenditure_line: '科目・内訳を開く',
  list_jurisdictions: '収録している自治体を確認',
  get_evaluation: '事業評価を開く',
  get_evaluation_sheet: '評価シートを開く',
  search_evaluation_sheets: '評価シートを検索',
  get_project: '事業を開く',
  search_projects: '事業を検索',
  count_evaluation_sheets: '評価シートを数える',
  get_revenue: '歳入を開く',
  search_revenue_subjects: '歳入を検索',
  search_revenue_details: '歳入の内訳を検索',
  get_revenue_line: '歳入の科目・内訳を開く',
  list_assembly_topics: '議会の論点を確認',
  get_assembly_topic: '議会の論点を開く',
  get_assembly_trend: '議会の傾向を確認',
  list_assembly_meetings: '会議録を検索',
  get_assembly_meeting: '会議録を開く',
  list_assembly_members: '議員を確認',
  get_population: '人口を確認',
  get_local_finance: '財政の指標を確認',
  fetch_page: '頁を読む',
  read_source_page: '資料を読む',
  show_money_flow: '入る→使うを描く',
  show_local_finance: '財政の図を描く',
  show_expenditure_table: '表を描く',
}

/** 見せる tool の部品。図・表を出した会話だけが読む */
const ViewBlock = React.lazy(() => import('./views/view-block'))
const hasView = (output: unknown) => typeof output === 'object' && output !== null && 'view' in output

function ToolMarker({ part }: { part: DynamicToolUIPart }) {
  const label = TOOL_LABELS[part.toolName] ?? part.toolName
  const failed = part.state === 'output-error' || (part.state === 'output-available' && (part.output as { isError?: boolean })?.isError)
  const done = part.state === 'output-available' && !failed
  return (
    <Marker>
      <MarkerIcon>{failed ? <WarningCircleIcon /> : done ? <CheckIcon /> : <Spinner />}</MarkerIcon>
      <MarkerContent className={done || failed ? undefined : 'shimmer'}>{failed ? `${label}に失敗しました` : label}</MarkerContent>
    </Marker>
  )
}

/** 最後の応答の tool の結果に付いた、次の質問の候補（結果の _meta）。複数の tool があれば後のものを使う */
function suggestionsOf(m: ChatMessage | undefined) {
  if (m?.role !== 'assistant') return []
  for (const p of m.parts.toReversed()) {
    if (p.type !== 'dynamic-tool' || p.state !== 'output-available') continue
    const found = readSuggestions((p.output as { _meta?: unknown } | undefined)?._meta)
    if (found.length > 0) return found
  }
  return []
}

export function Conversation({
  id,
  stored,
  header,
  scroller,
  autoFocus = true,
  context,
  beforeComposer,
  onSend,
  startAtTop = false,
  connect,
  preset,
}: {
  id: string
  stored: StoredSession
  /** 上に固定する見出し（ロゴや閉じるボタン） */
  header: React.ReactNode
  /** 会話をスクロールする箱。無ければ頁全体 */
  scroller?: React.RefObject<HTMLElement | null>
  autoFocus?: boolean
  /** 送るたびに読む、頁で見ているもの（自治体の頁の画面・選んだ文） */
  context?: () => string | undefined
  /** 続けて聞く入力欄の上に出すもの（選んだ文など） */
  beforeComposer?: React.ReactNode
  /** 続けて聞いたとき（選んだ文を外すなど） */
  onSend?: () => void
  /** 開いたときに一番下へ送らず、最初の問いと答えの頭から見せる（作り置きの答えから始めた会話） */
  startAtTop?: boolean
  /** stored に token が無い会話（作り置きの答えから始めた会話）で、続けて聞くときに会話を作る。Turnstile は押したときでなく、聞くときに通す */
  connect?: () => Promise<{ id: string; session: StoredSession }>
  /** 続きの問いに作り置きの答えがあれば返す。あれば AI に聞かずにその答えを足す */
  preset?: (question: string) => { answer: string; follow: string[]; source: string } | undefined
}) {
  // 頁の文脈は質問ごとに読み、その発言の metadata に持たせる（server が選んだ文は質問の直前の利用者の発言に、見ている画面は最後の質問のものだけを system prompt に入れる）
  const contextRef = React.useRef(context)
  contextRef.current = context
  // server の会話（id・token）。作り置きの答えから始めた会話は、続けて聞くまで作らない
  const live = React.useRef(stored.token ? { id, token: stored.token, expiresAt: stored.expiresAt } : undefined)
  const connectRef = React.useRef(connect)
  connectRef.current = connect
  // 続けて聞くときに会話を作る。Turnstile が操作を求めて待つ間も、止めるを押せば待たずに送信を終える（会話は裏で作り終えたら使う）
  const connecting = React.useRef<Promise<void> | undefined>(undefined)
  const fresh = React.useRef(false)
  const ensureLive = (signal?: AbortSignal) => {
    if (live.current) return Promise.resolve()
    if (!connectRef.current) return Promise.reject(new Error('会話を始められませんでした'))
    connecting.current ??= connectRef.current().then(
      (made) => {
        live.current = { id: made.id, token: made.session.token, expiresAt: made.session.expiresAt }
        fresh.current = true
      },
      (e) => {
        connecting.current = undefined
        throw e
      },
    )
    if (!signal) return connecting.current
    return Promise.race([
      connecting.current,
      new Promise<never>((_, reject) => {
        if (signal.aborted) reject(new DOMException('Aborted', 'AbortError'))
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
      }),
    ])
  }
  const ensureRef = React.useRef(ensureLive)
  ensureRef.current = ensureLive
  const transport = React.useMemo(
    () =>
      new LazyChatTransport(
        {
          api: '/api/chat',
          prepareSendMessagesRequest: ({ messages }) => {
            if (!live.current) throw new Error('会話を始められませんでした')
            // 別の頁で開くリンクが出るので、会話を作ったら最初の答えを待たずに保存しておく
            if (fresh.current) {
              fresh.current = false
              save(messages)
            }
            return {
              headers: { Authorization: `Bearer ${live.current.token}` },
              body: { id: live.current.id, messages: forServer(messages), ...(stored.entry ? { entry: stored.entry } : {}) },
            }
          },
        },
        (signal) => ensureRef.current(signal),
      ),
    [stored.entry],
  )
  const save = (messages: ChatMessage[]) =>
    !live.current || saveSession(live.current.id, { token: live.current.token, expiresAt: live.current.expiresAt, messages, ...(stored.entry ? { entry: stored.entry } : {}) })
  const { messages, sendMessage, setMessages, status, stop, error } = useChat<ChatMessage>({
    id,
    messages: (stored.messages ?? []) as ChatMessage[],
    transport,
    onFinish: ({ messages }) => save(messages),
  })
  const busy = status === 'submitted' || status === 'streaming'
  const onSendRef = React.useRef(onSend)
  onSendRef.current = onSend
  const presetRef = React.useRef(preset)
  presetRef.current = preset
  const send = React.useCallback((text: string, pageContext = contextRef.current?.()) => {
    // 作り置きの答えのある問いは、AI に聞かずに答えを足す
    const found = presetRef.current?.(text)
    if (found) {
      const at = Date.now().toString(36)
      setMessages((prev) => {
        const next: ChatMessage[] = [
          ...prev,
          { id: `preset-q-${at}`, role: 'user', parts: [{ type: 'text', text }] },
          { id: `preset-a-${at}`, role: 'assistant', parts: [{ type: 'text', text: found.answer }], metadata: { follow: found.follow, source: found.source } },
        ]
        save(next)
        return next
      })
      onSendRef.current?.()
      return
    }
    const ctx = pageContext?.slice(0, MAX_CONTEXT)
    void sendMessage({ text, ...(ctx ? { metadata: { context: ctx } } : {}) })
    onSendRef.current?.()
  }, [sendMessage, setMessages])
  // 入口で入力した最初の質問を1回だけ送る（StrictMode の二重実行でも1回）
  const sent = React.useRef(false)
  React.useEffect(() => {
    if (sent.current || !stored.pending) return
    sent.current = true
    saveSession(id, { token: stored.token, expiresAt: stored.expiresAt, messages: stored.messages, ...(stored.entry ? { entry: stored.entry } : {}) })
    // 入口で書いた最初の質問は、書いたときの文脈（選んだ文を含む）で送る
    send(stored.pending, stored.pendingContext)
  }, [id, stored, send])

  // 一番下を読んでいる間は、送ったときも配信中も画面全体を最下部へ追う。利用者が少しでも上へ動かしたらすぐ追うのをやめ、下端の近くまで戻したらまた追う
  // （下端からの距離だけで決めると、少し上へ動かしても下端の近くの間は下へ引き戻される）
  // 上下のフェード（scroll-fade と同じ見え方）は、頁の端にいる側では出さない
  const pinned = React.useRef(!startAtTop)
  const lastTop = React.useRef(0)
  const [fade, setFade] = React.useState({ top: false, bottom: false })
  const box = React.useCallback(() => {
    const el = scroller?.current
    return el
      ? { top: el.scrollTop, height: el.scrollHeight, view: el.clientHeight, target: el as HTMLElement | Window }
      : { top: window.scrollY, height: document.documentElement.scrollHeight, view: window.innerHeight, target: window as HTMLElement | Window }
  }, [scroller])
  const measure = React.useCallback(() => {
    const b = box()
    const rest = b.height - b.top - b.view
    // 上へ動いたら外す。下に付いたまま会話が縮んで位置が詰まったとき（rest が 0）は外さない。
    // 付け直すのは、下へ動かして下端の近くに来たときと、下端に着いたときだけ（止まっている間に会話が伸びても付け直さない）
    if (b.top < lastTop.current - 1 && rest > 1) pinned.current = false
    else if (rest <= 1 || (b.top > lastTop.current + 1 && rest < NEAR_BOTTOM_PX)) pinned.current = true
    lastTop.current = b.top
    const top = b.top > FADE_EDGE_PX
    const bottom = rest > FADE_EDGE_PX
    setFade((f) => (f.top === top && f.bottom === bottom ? f : { top, bottom }))
  }, [box])
  React.useEffect(() => {
    const target = box().target
    target.addEventListener('scroll', measure, { passive: true })
    window.addEventListener('resize', measure)
    return () => {
      target.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [measure, box])
  // ソフトキーボードは iOS・Android（既定）でレイアウトの高さを縮めず、下に固定した入力欄が裏に隠れる。見えている範囲の下端へ持ち上げる
  React.useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const lift = () => root.style.setProperty('--kb', `${Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop))}px`)
    lift()
    vv.addEventListener('resize', lift)
    vv.addEventListener('scroll', lift)
    return () => {
      vv.removeEventListener('resize', lift)
      vv.removeEventListener('scroll', lift)
      root.style.removeProperty('--kb')
    }
  }, [])
  React.useEffect(() => {
    if (status === 'submitted') pinned.current = true
    if (pinned.current) box().target.scrollTo({ top: box().height })
    measure()
  }, [messages, status, measure, box])
  // 図・表の部品は lazy で後から描かれ、会話の高さが伸びる。下に付いて読んでいた人は下に付いたままにする
  const follow = React.useCallback(() => {
    if (pinned.current) box().target.scrollTo({ top: box().height })
    measure()
  }, [measure, box])

  const lastMessage = messages.at(-1)
  const suggestions = busy ? [] : lastMessage?.metadata?.follow ? lastMessage.metadata.follow.map((q) => ({ label: q, prompt: q })) : suggestionsOf(lastMessage)
  // 応答の生成中で、画面に動くものが無い間は「考えています」を出す。止まって見えないように。
  // 出すのは送った直後と、tool の結果が返ったあと次を組み立てている間だけ。文が出始めたあとは出さない（書き終えた答えの下に出ないように）
  const last = messages.at(-1)?.parts.at(-1)
  const thinking =
    status === 'submitted' ||
    (status === 'streaming' &&
      (last === undefined || last.type === 'step-start' || (last.type === 'dynamic-tool' && (last.state === 'output-available' || last.state === 'output-error'))))
  return (
    <div className={`flex w-full flex-col ${scroller ? 'min-h-full' : 'min-h-[calc(100dvh-var(--site-header))]'}`}>
      {/* 頁全体で読むときはサイトのヘッダーの下に貼り付け、drawer の中では drawer の頭に貼り付ける */}
      <div className={`glass sticky z-20 ${scroller ? 'top-0' : 'top-(--site-header) transition-[top] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none'}`}>
      {header}
      <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-full h-10 bg-gradient-to-b from-background to-transparent transition-opacity duration-200 ${fade.top ? 'opacity-100' : 'opacity-0'}`} />
      </div>
      <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4">
        <div className="flex flex-1 flex-col gap-4 pb-6">
          {messages.map((m) => (
            <div key={m.id}>
              {m.role === 'user' && m.metadata?.context ? <ContextNote text={m.metadata.context} /> : null}
              <Message align={m.role === 'user' ? 'end' : 'start'}>
                <MessageContent>
                  {m.parts.map((p, i) => {
                    if (p.type === 'text' && p.text.trim())
                      return (
                        <Bubble key={i} variant={m.role === 'user' ? 'secondary' : 'ghost'} align={m.role === 'user' ? 'end' : 'start'}>
                          <BubbleContent className={m.role === 'user' ? 'whitespace-pre-wrap' : undefined}>{m.role === 'user' ? p.text : <Markdown text={p.text} />}</BubbleContent>
                        </Bubble>
                      )
                    if (p.type !== 'dynamic-tool') return null
                    return (
                      <React.Fragment key={i}>
                        <ToolMarker part={p} />
                        {p.state === 'output-available' && hasView(p.output) ? (
                          <React.Suspense fallback={null}>
                            <ViewBlock output={p.output} onShown={follow} />
                          </React.Suspense>
                        ) : null}
                      </React.Fragment>
                    )
                  })}
                  {m.metadata?.source ? <p className="px-1 text-xs text-muted-foreground">作り置きの答え・出典: {m.metadata.source}</p> : null}
                </MessageContent>
              </Message>
            </div>
          ))}
          {suggestions.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {suggestions.map((s) => (
                <Button key={s.label} variant="outline" size="sm" className="h-auto whitespace-normal py-2 text-left" onClick={() => send(s.prompt)}>
                  {s.label}
                </Button>
              ))}
            </div>
          ) : null}
          {thinking ? (
            <div>
              <Marker>
                <MarkerContent className="shimmer">考えています</MarkerContent>
              </Marker>
            </div>
          ) : null}
          {error ? (
            <div>
              <Marker>
                <MarkerIcon>
                  <WarningCircleIcon />
                </MarkerIcon>
                <MarkerContent className="text-destructive">{errorMessage(error)}</MarkerContent>
              </Marker>
            </div>
          ) : null}
        </div>
      </div>
      <div className={"sticky bottom-0 z-20 bg-background"} style={{ transform: 'translateY(calc(-1 * var(--kb, 0px)))' }}>
        <div aria-hidden className={`pointer-events-none absolute inset-x-0 bottom-full h-10 bg-gradient-to-t from-background to-transparent transition-opacity duration-200 ${fade.bottom ? 'opacity-100' : 'opacity-0'}`} />
        <div className={`mx-auto w-full max-w-3xl px-4 pt-2 ${scroller ? 'pb-[max(1rem,env(safe-area-inset-bottom))]' : 'pb-[calc(2rem+env(safe-area-inset-bottom))] sm:pb-12'}`}>
          {beforeComposer}
          <Composer onSubmit={send} onStop={stop} busy={busy} placeholder="続けて聞く" autoFocus={autoFocus} compact transitionName={scroller ? undefined : ASK_COMPOSER} />
        </div>
      </div>
    </div>
  )
}

/** 質問に添えた頁の文脈。質問の吹き出しとは分けて、その上に小さく出す。選んだ文はいつも見せ、画面の様子は開いて読む */
function ContextNote({ text }: { text: string }) {
  const { quote, screen } = splitContext(text)
  return (
    <div className="mb-2 ml-auto flex max-w-[85%] flex-col items-end gap-1 text-xs text-muted-foreground">
      {/* oxlint-disable-next-line design/color-opacity -- 既存のずれ。直すか例外にするか決めるまで */}
      {quote ? <blockquote className="line-clamp-3 border-l-2 border-primary/60 pl-3 text-left">{quote}</blockquote> : null}
      {screen ? (
        <details className="group/ctx text-right">
          <summary className="cursor-pointer list-none select-none hover:text-foreground [&::-webkit-details-marker]:hidden">見ていた画面を添えています</summary>
          <p className="mt-1 whitespace-pre-wrap text-left">{screen}</p>
        </details>
      ) : null}
    </div>
  )
}

/** server の JSON のエラー（{ error: { message } }）なら、その文言を出す */
function errorMessage(error: Error) {
  try {
    const body = JSON.parse(error.message) as { error?: { message?: string } }
    if (body.error?.message) return body.error.message
  } catch {}
  return error.message || '応答を受け取れませんでした'
}

