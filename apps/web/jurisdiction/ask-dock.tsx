import * as React from 'react'
import { createPortal } from 'react-dom'
import { ArrowSquareOutIcon, ArrowUpIcon, NotePencilIcon, QuotesIcon, RobotIcon, XIcon } from '@phosphor-icons/react'
import { Link } from '../nav/link'
import { SessionVerifier, StartForm } from '../chat/start-form'
import type { StoredSession } from '../chat/store'
import { QUOTE_PREFIX } from '../chat/history'
import { Hint } from '@/components/hint'
import { reiwa } from './types'
import { myTownContext } from '../home/towns'
import { onPageScroll, pageScrollY, scrollPageTo, setSidePanel } from '../nav/page-scroll'
const DOCK_CLOSE_SCROLL_PX = 80
const FOCUS_SCROLL_GRACE_MS = 800
const QUOTE_MAX = 600
const QUOTE_OPEN_DELAY = 350
const DRAWER_DRAG_CLOSE = 80
const WIDE_QUERY = '(min-width: 768px)'
const SIDE_WIDTH = 440

const Conversation = React.lazy(() => import('../chat/conversation').then((m) => ({ default: m.Conversation })))

const SCREEN_TEXT_MAX = 1200
const SCREEN_SKIP = 'nav, script, style, noscript, template, [aria-hidden="true"], [hidden], [inert]'

const screenText = (exclude: (Node | null)[]) => {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      const parent = node.parentElement
      if (!parent || !node.textContent?.trim()) return NodeFilter.FILTER_REJECT
      if (parent.closest(SCREEN_SKIP) || exclude.some((el) => el?.contains(node))) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const range = document.createRange()
  const lines: string[] = []
  let length = 0
  for (let node = walker.nextNode(); node && length < SCREEN_TEXT_MAX; node = walker.nextNode()) {
    range.selectNodeContents(node)
    const r = range.getBoundingClientRect()
    if (!(r.width > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth)) continue
    const style = getComputedStyle(node.parentElement!)
    if (style.visibility === 'hidden' || Number(style.opacity) === 0) continue
    const text = node.textContent!.replace(/\s+/g, ' ').trim()
    if (text === lines.at(-1)) continue
    lines.push(text)
    length += text.length + 1
  }
  return lines.join(' ').slice(0, SCREEN_TEXT_MAX)
}

const BACK_TO_TOP_AFTER = 800
function BackToTop({ hidden }: { hidden: boolean }) {
  const [shown, setShown] = React.useState(false)
  React.useEffect(() => {
    const onScroll = () => setShown(pageScrollY() > BACK_TO_TOP_AFTER)
    onScroll()
    return onPageScroll(onScroll)
  }, [])
  const off = hidden || !shown
  return (
    <Hint label="上に戻る">
      <button
        type="button"
        aria-label="上に戻る"
        onClick={() => scrollPageTo({ top: 0, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}
        tabIndex={off ? -1 : 0}
        aria-hidden={off}
        className={`fixed bottom-[max(16px,env(safe-area-inset-bottom))] left-4 z-20 grid size-11 place-items-center rounded-full border bg-background text-muted-foreground shadow-md transition-[opacity,transform] duration-200 hover:border-primary hover:text-foreground motion-reduce:transition-none ${off ? 'pointer-events-none translate-y-4 opacity-0' : ''}`}
      >
        <ArrowUpIcon className="size-4" aria-hidden="true" />
      </button>
    </Hint>
  )
}

export type PresetAnswer = { answer: string; follow: string[]; source: string }
export interface AskHandle {
  openPreset: (question: string) => void
  openAsk: () => void
  describe: () => string
}

export function AskDock({ name, code, sitekey, year, section, detail, page, askLabel = `${name}について質問`, preset, handle, startOpen = true, launcher = true }: {
  name: string
  launcher?: boolean
  startOpen?: boolean
  askLabel?: string
  page?: string
  code: string
  sitekey: string
  year?: number
  section?: string
  detail?: () => string
  preset?: (question: string) => PresetAnswer | undefined
  handle?: React.RefObject<AskHandle | null>
}) {
  const [open, setOpen] = React.useState(startOpen)
  const [chat, setChat] = React.useState<{ id: string; key: string; session: StoredSession; live: boolean; title: string }>()
  const connectRef = React.useRef<(() => Promise<{ id: string; session: StoredSession }>) | undefined>(undefined)
  const [drawer, setDrawer] = React.useState(false)
  const [quote, setQuote] = React.useState('')
  const dock = React.useRef<HTMLDivElement>(null)
  const sheet = React.useRef<HTMLDivElement>(null)
  const scroller = React.useRef<HTMLDivElement>(null)
  const anchor = React.useRef(0)
  const pointerHeld = React.useRef(false)
  const cancelReveal = React.useRef(() => {})
  const focusedAt = React.useRef(0)
  const show = React.useCallback(() => {
    if (chat) return setDrawer(true)
    anchor.current = window.scrollY
    setOpen(true)
    requestAnimationFrame(() => dock.current?.querySelector<HTMLElement>('textarea, input')?.focus())
  }, [chat])
  React.useEffect(() => {
    if (!open || chat) return
    const close = () => {
      const field = dock.current?.querySelector<HTMLTextAreaElement | HTMLInputElement>('textarea, input')
      if (field?.value.trim()) return
      if (field && document.activeElement === field) field.blur()
      setOpen(false)
    }
    const onScroll = (e: Event) => {
      if (Date.now() - focusedAt.current < FOCUS_SCROLL_GRACE_MS) { anchor.current = window.scrollY; return }
      const target = e.target
      if (target === document || target === document.documentElement) {
        if (Math.abs(window.scrollY - anchor.current) > DOCK_CLOSE_SCROLL_PX) close()
      } else if (target instanceof Node && !dock.current?.contains(target)) close()
    }
    document.addEventListener('scroll', onScroll, { passive: true, capture: true })
    return () => document.removeEventListener('scroll', onScroll, { capture: true })
  }, [open, chat])

  React.useEffect(() => {
    const onSelect = () => {
      const sel = document.getSelection()
      const node = sel?.anchorNode
      const inside = (n: Node | null | undefined) => !!n && (dock.current?.contains(n) || sheet.current?.contains(n))
      if (inside(node)) return
      const el = node instanceof Element ? node : node?.parentElement
      if (el?.closest('input, textarea, [contenteditable="true"]')) return
      const text = sel && !sel.isCollapsed ? sel.toString().replace(/\s+/g, ' ').trim() : ''
      setQuote(text.slice(0, QUOTE_MAX))
    }
    document.addEventListener('selectionchange', onSelect)
    return () => document.removeEventListener('selectionchange', onSelect)
  }, [])

  React.useEffect(() => {
    if (!quote) return
    const reveal = () => {
      if (chat) {
        if (matchMedia(WIDE_QUERY).matches) setDrawer(true)
        return
      }
      anchor.current = window.scrollY
      setOpen(true)
    }
    const onUp = () => reveal()
    const timer = setTimeout(() => {
      if (pointerHeld.current) window.addEventListener('pointerup', onUp, { once: true })
      else reveal()
    }, QUOTE_OPEN_DELAY)
    const cancel = () => {
      clearTimeout(timer)
      window.removeEventListener('pointerup', onUp)
    }
    cancelReveal.current = cancel
    return cancel
  }, [quote, chat])

  const describe = () => {
    const screen = screenText([dock.current, sheet.current])
    return [
      `${page ?? `${name}の頁`}（${location.pathname}）を見ている`,
      `自治体コード: ${code}`,
      year === undefined ? '' : `年度: ${reiwa(year)}（${year}年度）`,
      myTownContext(),
      section ? `いま読んでいる節: ${section}` : '',
      detail?.() ?? '',
      quote ? `${QUOTE_PREFIX}「${quote}」` : '',
      screen ? `画面に見えている文字: ${screen}` : '',
    ]
      .filter(Boolean)
      .join('\n')
  }

  const close = React.useCallback(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    cancelReveal.current()
    if (drawer) setDrawer(false)
    else setOpen(false)
  }, [drawer])
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelReveal.current()
      if (e.key === 'Escape' && (drawer || open)) {
        close()
        return
      }
      const t = e.target as HTMLElement | null
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || t?.closest('input, textarea, [contenteditable="true"]')) return
      e.preventDefault()
      show()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [show, open, drawer, close])

  const lastInput = React.useRef(0)
  React.useEffect(() => {
    const mark = () => (lastInput.current = performance.now())
    const press = () => {
      mark()
      pointerHeld.current = true
    }
    const release = () => (pointerHeld.current = false)
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('pointerup', release, true)
    window.addEventListener('pointercancel', release, true)
    window.addEventListener('keydown', mark, true)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('pointerup', release, true)
      window.removeEventListener('pointercancel', release, true)
      window.removeEventListener('keydown', mark, true)
    }
  }, [])
  const onDockBlur = (e: React.FocusEvent) => {
    if (e.relatedTarget || !matchMedia('(pointer: fine)').matches) return
    if (performance.now() - lastInput.current < 50) return
    requestAnimationFrame(() => {
      if (document.hasFocus() && document.visibilityState === 'visible' && !dock.current?.contains(document.activeElement)) setOpen(false)
    })
  }

  React.useEffect(() => {
    if (!drawer) return
    const body = document.body.style
    const saved = body.overflow
    const apply = () => {
      const wide = matchMedia(WIDE_QUERY).matches
      body.overflow = wide ? saved : 'hidden'
      setSidePanel('ask', wide ? SIDE_WIDTH : 0)
    }
    apply()
    const media = matchMedia(WIDE_QUERY)
    media.addEventListener('change', apply)
    return () => {
      media.removeEventListener('change', apply)
      body.overflow = saved
      setSidePanel('ask', 0)
    }
  }, [drawer])

  const hideDrawer = () => {
    cancelReveal.current()
    setDrawer(false)
  }

  const drag = React.useRef<{ y: number; dy: number }>(undefined)
  const [dragY, setDragY] = React.useState(0)
  const onHandleDown = (e: React.PointerEvent) => {
    drag.current = { y: e.clientY, dy: 0 }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const onHandleMove = (e: React.PointerEvent) => {
    if (!drag.current) return
    drag.current.dy = Math.max(0, e.clientY - drag.current.y)
    setDragY(drag.current.dy)
  }
  const onHandleUp = () => {
    if (drag.current && drag.current.dy > DRAWER_DRAG_CLOSE) hideDrawer()
    drag.current = undefined
    setDragY(0)
  }

  const start = (id: string, session: StoredSession) => {
    setChat({ id, key: id, session, live: true, title: session.pending ?? name })
    setDrawer(true)
    setOpen(false)
    setQuote('')
  }
  React.useImperativeHandle(handle, () => ({
    openPreset: (question) => {
      const found = preset?.(question)
      if (!found) return
      const at = Date.now().toString(36)
      const session: StoredSession = {
        token: '',
        expiresAt: 0,
        entry: location.pathname,
        messages: [
          { id: `preset-q-${at}`, role: 'user', parts: [{ type: 'text', text: question }] },
          { id: `preset-a-${at}`, role: 'assistant', parts: [{ type: 'text', text: found.answer }], metadata: { follow: found.follow, source: found.source } },
        ],
      }
      void import('../chat/conversation').catch(() => {})
      setChat({ id: `preset-${at}`, key: `preset-${at}`, session, live: false, title: question })
      setDrawer(true)
      setOpen(false)
      setQuote('')
    },
    openAsk: () => restart(),
    describe,
  }))
  const connect = async () => {
    if (!connectRef.current) throw new Error('会話を始められませんでした')
    const key = chat?.key
    const made = await connectRef.current()
    setChat((c) => (c && c.key === key ? { ...c, id: made.id, live: true } : c))
    return made
  }

  const restart = () => {
    setChat(undefined)
    setDrawer(false)
    anchor.current = pageScrollY()
    setOpen(true)
    requestAnimationFrame(() => dock.current?.querySelector<HTMLElement>('textarea, input')?.focus())
  }

  const header = chat ? (
    <div
      className="flex touch-none cursor-grab flex-col items-center px-4 pb-2 pt-2 active:cursor-grabbing md:cursor-auto md:touch-auto md:pt-3"
      onPointerDown={onHandleDown}
      onPointerMove={onHandleMove}
      onPointerUp={onHandleUp}
      onPointerCancel={onHandleUp}
    >
      <span aria-hidden="true" className="mb-2 h-1.5 w-10 rounded-full bg-border md:hidden" />
      <div className="mx-auto flex w-full max-w-3xl items-center justify-between gap-2" onPointerDown={(e) => e.stopPropagation()}>
        <span className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground"><RobotIcon className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="truncate">{chat.title}</span></span>
        <div className="flex items-center gap-1 text-muted-foreground">
          {chat.live ? <Hint label="会話を別の頁で開く"><Link href={`/s/${chat.id}`} aria-label="会話を別の頁で開く" className="rounded-lg p-2 hover:bg-secondary hover:text-foreground"><ArrowSquareOutIcon className="size-4" /></Link></Hint> : null}
          <Hint label="新しい会話"><button type="button" onClick={restart} aria-label="新しい会話" className="rounded-lg p-2 hover:bg-secondary hover:text-foreground"><NotePencilIcon className="size-4" /></button></Hint>
          <Hint label="閉じる（Esc）"><button type="button" onClick={hideDrawer} aria-label="閉じる" className="rounded-lg p-2 hover:bg-secondary hover:text-foreground"><XIcon className="size-4" /></button></Hint>
        </div>
      </div>
    </div>
  ) : null

  const chip = quote ? (
    <div className="mb-2 flex min-w-0 max-w-full items-center gap-2 self-start rounded-full border bg-background py-1 pl-3 pr-1 text-xs text-muted-foreground shadow-sm">
      <QuotesIcon className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0 truncate"><span className="sr-only">選んだ文: </span>{quote}</span>
      <button type="button" onClick={() => setQuote('')} aria-label="選んだ文を外す" className="shrink-0 rounded-full p-1 hover:bg-secondary hover:text-foreground"><XIcon className="size-3" /></button>
    </div>
  ) : null

  const docked = open && !chat && launcher
  const hideLauncher = docked || drawer || (!launcher && !chat)
  return (
    <>
      <BackToTop hidden={docked || drawer} />
      <div ref={dock} onBlur={onDockBlur} onFocus={() => { focusedAt.current = Date.now(); anchor.current = window.scrollY }} className={`fixed inset-x-0 bottom-0 z-20 md:right-(--side-panel,0px) bg-gradient-to-t from-background from-60% to-transparent px-4 pb-[max(14px,env(safe-area-inset-bottom))] pt-3 transition-[opacity,transform] duration-200 motion-reduce:transition-none ${docked ? '' : 'pointer-events-none translate-y-4 opacity-0'}`} inert={!docked}>
        <div className="mx-auto max-w-[720px]">
          <StartForm
            sitekey={sitekey}
            placeholder={askLabel}
            context={describe}
            onStart={start}
            before={chip}
          />
        </div>
      </div>
      <button
        type="button"
        onClick={show}
        aria-keyshortcuts="/"
        className={`fixed bottom-[max(16px,env(safe-area-inset-bottom))] right-4 z-20 inline-flex items-center gap-2 rounded-full border bg-background px-4 py-3 text-sm shadow-md transition-[opacity,transform] duration-200 hover:border-primary motion-reduce:transition-none ${hideLauncher ? 'pointer-events-none translate-y-4 opacity-0' : ''}`}
        tabIndex={hideLauncher ? -1 : 0}
        aria-hidden={hideLauncher}
      >
        <RobotIcon className="size-4 text-primary" aria-hidden="true" />
        {chat ? '会話に戻る' : askLabel}
      </button>
      {chat ? createPortal(
        <>
          {/* oxlint-disable-next-line design/color-opacity */}
          <div aria-hidden="true" onClick={hideDrawer} className={`fixed inset-0 z-30 bg-foreground/20 md:hidden transition-opacity duration-300 motion-reduce:transition-none ${drawer ? '' : 'pointer-events-none opacity-0'}`} />
          <div
            ref={sheet}
            role="dialog"
            aria-label={`${name}についての会話`}
            inert={!drawer}
            style={dragY ? { transform: `translateY(${dragY}px)`, transition: 'none' } : undefined}
            className={`fixed inset-x-0 bottom-0 z-50 mx-auto flex h-[88dvh] max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-b-0 bg-background shadow-2xl transition-transform duration-300 ease-out motion-reduce:transition-none md:inset-x-auto md:right-0 md:top-0 md:h-auto md:w-[440px] md:max-w-none md:rounded-none md:border-y-0 md:border-r-0 md:shadow-xl ${drawer ? '' : 'translate-y-[calc(100%+48px)] md:translate-x-[calc(100%+48px)] md:translate-y-0'}`}
          >
            <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
              <React.Suspense fallback={<p className="p-6 text-sm text-muted-foreground">会話を開いています…</p>}>
                <Conversation key={chat.key} id={chat.key} stored={chat.session} startAtTop={!chat.live} autoFocus={chat.live} connect={connect} preset={preset} header={header} scroller={scroller} context={describe} beforeComposer={<>{chat.live ? null : <SessionVerifier sitekey={sitekey} connectRef={connectRef} />}{chip}</>} onSend={() => setQuote('')} />
              </React.Suspense>
            </div>
          </div>
        </>,
        document.body,
      ) : null}
    </>
  )
}
