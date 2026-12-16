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

export const ASK_COMPOSER = 'ask-composer'

const FADE_EDGE_PX = 4
const NEAR_BOTTOM_PX = 120

type Metadata = { context?: string; follow?: string[]; source?: string }
type ChatMessage = UIMessage<Metadata>

const TOOL_LABELS: Record<string, string> = {
  search_expenditure_subjects: '支出を検索',
  search_expenditure_details: '内訳を検索',
  get_expenditure_subject: '科目を開く',
  get_expenditure_detail: '内訳を開く',
  list_jurisdictions: '収録している自治体を確認',
  get_evaluation: '事業評価を開く',
  get_evaluation_sheet: '評価シートを開く',
  search_evaluation_sheets: '評価シートを検索',
  list_projects: '事業を一覧',
  get_project: '事業を開く',
  list_project_years: '事業の年度を開く',
  search_project_years: '事業を検索',
  count_evaluation_sheets: '評価シートを数える',
  list_revenues: '歳入を開く',
  search_revenue_subjects: '歳入を検索',
  search_revenue_details: '歳入の内訳を検索',
  get_revenue_subject: '歳入の科目を開く',
  get_revenue_detail: '歳入の内訳を開く',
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
  header: React.ReactNode
  scroller?: React.RefObject<HTMLElement | null>
  autoFocus?: boolean
  context?: () => string | undefined
  beforeComposer?: React.ReactNode
  onSend?: () => void
  startAtTop?: boolean
  connect?: () => Promise<{ id: string; session: StoredSession }>
  preset?: (question: string) => { answer: string; follow: string[]; source: string } | undefined
}) {
  const contextRef = React.useRef(context)
  contextRef.current = context
  const live = React.useRef(stored.token ? { id, token: stored.token, expiresAt: stored.expiresAt } : undefined)
  const connectRef = React.useRef(connect)
  connectRef.current = connect
  const connecting = React.useRef<Promise<void> | undefined>(undefined)
  const saveOnNextSend = React.useRef(false)
  const ensureLive = (signal?: AbortSignal) => {
    if (live.current) return Promise.resolve()
    if (!connectRef.current) return Promise.reject(new Error('会話を始められませんでした'))
    connecting.current ??= connectRef.current().then(
      (made) => {
        live.current = { id: made.id, token: made.session.token, expiresAt: made.session.expiresAt }
        saveOnNextSend.current = true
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
            if (saveOnNextSend.current) {
              saveOnNextSend.current = false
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
  const sent = React.useRef(false)
  React.useEffect(() => {
    if (sent.current || !stored.pending) return
    sent.current = true
    saveSession(id, { token: stored.token, expiresAt: stored.expiresAt, messages: stored.messages, ...(stored.entry ? { entry: stored.entry } : {}) })
    send(stored.pending, stored.pendingContext)
  }, [id, stored, send])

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
  const follow = React.useCallback(() => {
    if (pinned.current) box().target.scrollTo({ top: box().height })
    measure()
  }, [measure, box])

  const lastMessage = messages.at(-1)
  const suggestions = busy ? [] : lastMessage?.metadata?.follow ? lastMessage.metadata.follow.map((q) => ({ label: q, prompt: q })) : suggestionsOf(lastMessage)
  const last = messages.at(-1)?.parts.at(-1)
  const thinking =
    status === 'submitted' ||
    (status === 'streaming' &&
      (last === undefined || last.type === 'step-start' || (last.type === 'dynamic-tool' && (last.state === 'output-available' || last.state === 'output-error'))))
  return (
    <div className={`flex w-full flex-col ${scroller ? 'min-h-full' : 'min-h-[calc(100dvh-var(--site-header))]'}`}>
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

function ContextNote({ text }: { text: string }) {
  const { quote, screen } = splitContext(text)
  return (
    <div className="mb-2 ml-auto flex max-w-[85%] flex-col items-end gap-1 text-xs text-muted-foreground">
      {/* oxlint-disable-next-line design/color-opacity */}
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

function errorMessage(error: Error) {
  try {
    const body = JSON.parse(error.message) as { error?: { message?: string } }
    if (body.error?.message) return body.error.message
  } catch {}
  return error.message || '応答を受け取れませんでした'
}

