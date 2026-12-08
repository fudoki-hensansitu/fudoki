import * as React from 'react'
import { encode } from 'uqr'
import { ArrowRightIcon, CaretDownIcon, CheckIcon, LinkIcon, XLogoIcon } from '@phosphor-icons/react'
import { cn } from '../lib/cn'
import { titleClass } from '../components/title'
import { STANDARD, residentTax, type Household, type ResidentTax } from '../lib/tax'
import { FUDOKI_ORIGIN, SITE_ORIGIN, apportion, perHeadParts, reiwa, withUnits, yearName, type Field, type YearView } from '../lib/fudoki'
import { FieldIcon } from '../components/parts'
import { BEAT, COUNT_MS, FOLLOW_MS, PRINT_MS, READ_MS, SCROLL_MS } from './motion'
import './receipt.css'

function useLatest<T>(value: T) {
  const ref = React.useRef(value)
  ref.current = value
  return ref
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const beat = (delay: number): React.CSSProperties => ({ animationDelay: `${delay}ms` })

const amountEm = (yen: number) => [...withUnits(yen)].reduce((w, ch) => w + (ch === ',' ? 0.32 : ch >= '0' && ch <= '9' ? 0.68 : 0.85), 0.75)

const ROLL_MIN = 700

function Odometer({ to, delay = 0 }: { to: number; delay?: number }) {
  const final = withUnits(to)
  const n = final.replace(/\D/g, '').length
  let k = n
  return (
    <span className="whitespace-nowrap tabular-nums">
      <span className="sr-only">{final}円</span>
      <span aria-hidden="true">
        {[...final].map((ch, i) => {
          if (ch === ',') return <span key={i}>{ch}</span>
          if (ch < '0' || ch > '9') return <small key={i} className="mx-1 text-[0.55em]">{ch}</small>
          k--
          const r = n > 1 ? k / (n - 1) : 1
          const steps = (1 + Math.round(r * 2)) * 10 + Number(ch)
          const style = { '--to': `${-steps}em`, animationDuration: `${Math.round(ROLL_MIN + (COUNT_MS - ROLL_MIN) * r)}ms`, animationDelay: `${delay}ms` } as React.CSSProperties
          return (
            <span key={i} className="rm-digit">
              <span className="invisible">{ch}</span>
              <span className="rm-reel" style={style}>
                {Array.from({ length: steps + 1 }, (_, j) => (
                  <span key={j}>{j % 10}</span>
                ))}
              </span>
            </span>
          )
        })}
        <small className="ml-1 text-[0.55em]">円</small>
      </span>
    </span>
  )
}

const absolute = (url: string) => (typeof location === 'undefined' ? url : new URL(url, location.origin).href)

const shareUrl = (path: string, year: number) => `${SITE_ORIGIN}${path}?${new URLSearchParams({ year: String(year) })}`
const SHARE_TEXT = '私のお金はどこへ行った？ | 風土記'

const canShareImage = () => {
  if (typeof navigator === 'undefined' || !navigator.canShare || !matchMedia('(pointer: coarse)').matches) return false
  return navigator.canShare({ files: [new File([''], 'receipt.png', { type: 'image/png' })] })
}

function Share({ url }: { url: string }) {
  const [copied, setCopied] = React.useState(false)
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined)
  const root = React.useRef<HTMLDivElement>(null)
  const image = React.useRef<File | null>(null)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  React.useEffect(() => {
    if (!canShareImage()) return
    let alive = true
    const t = setTimeout(() => {
      const el = root.current?.closest('.rc-ribbon') ? null : root.current?.closest<HTMLElement>('.rc-paper')
      if (!el) return
      void import('./snap')
        .then(({ paperCanvas }) => {
          const qr = el.querySelector('.rc-qr')
          const height = qr ? qr.getBoundingClientRect().bottom - el.getBoundingClientRect().top + 34 : undefined
          return paperCanvas(el, { scale: 2, shade: false, skip: '[data-snap-skip]', height })
        })
        .then((c) => new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png')))
        .then((b) => {
          if (alive && b) image.current = new File([b], 'fudoki-receipt.png', { type: 'image/png' })
        }, () => {})
    }, PRINT_MS + 200)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [])
  const copy = async () => {
    if (!(await navigator.clipboard.writeText(url).then(() => true, () => false))) return
    setCopied(true)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }
  const intent = `https://x.com/intent/post?${new URLSearchParams({ text: SHARE_TEXT, url })}`
  const post = (e: React.MouseEvent) => {
    const file = image.current
    if (!file || !navigator.canShare?.({ files: [file] })) return
    e.preventDefault()
    navigator.share({ files: [file], text: `${SHARE_TEXT} ${url}` }).catch((err: unknown) => {
      if (!(err instanceof DOMException && err.name === 'AbortError')) window.open(intent, '_blank', 'noopener')
    })
  }
  const round = 'inline-flex size-10 items-center justify-center rounded-full border border-border transition-colors hover:bg-card'
  return (
    <div ref={root} data-snap-skip className="flex items-center gap-2">
      <a href={intent} onClick={post} target="_blank" rel="noopener noreferrer" aria-label="Xでシェア" className={round}>
        <XLogoIcon className="size-5" />
      </a>
      <button type="button" onClick={() => void copy()} aria-label={copied ? 'リンクをコピーしました' : 'リンクをコピー'} className={round}>
        {copied ? <CheckIcon className="size-5" /> : <LinkIcon className="size-5" />}
      </button>
    </div>
  )
}

function Qr({ url }: { url: string }) {
  const href = absolute(url)
  const { data, size } = React.useMemo(() => encode(href, { border: 0 }), [href])
  const d = data.flatMap((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : ''))).join('')
  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="rc-qr" role="img" aria-label="このレシートを開く QR コード" shapeRendering="crispEdges">
      <path d={d} fill="currentColor" />
    </svg>
  )
}

const Yen = ({ n, className }: { n: number; className?: string }) => (
  <span className={`whitespace-nowrap tabular-nums ${className ?? ''}`}>
    {n.toLocaleString('ja-JP')}
    <small className="ml-1 text-[0.55em]">円</small>
  </span>
)

const TOP_ITEMS = 5

function FieldRow({ f, yen, base }: { f: Field; yen: number; base: string }) {
  const [open, setOpen] = React.useState(false)
  const shown = f.items.slice(0, TOP_ITEMS)
  const parts = apportion([...shown.map((m) => m.yen), Math.max(0, f.yen - shown.reduce((a, m) => a + m.yen, 0))], yen)
  const top = shown.map((m, i) => ({ id: m.id, name: m.name, yen: parts[i]! }))
  const rest = parts[shown.length]!
  const id = React.useId()
  return (
    <li>
      <button type="button" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} className="block w-full rounded-lg px-2 py-2 text-left transition-colors hover:bg-card">
        <span className="flex items-baseline gap-2 text-sm">
          <FieldIcon id={f.id} className="size-[18px] shrink-0 self-center text-muted-foreground" />
          <span className="whitespace-nowrap">{f.name}</span>
          <span className="rc-lead" />
          <Yen n={yen} className="text-base" />
          <CaretDownIcon className={cn('size-3.5 shrink-0 self-center text-muted-foreground transition-transform duration-200', open && 'rotate-180')} aria-hidden="true" />
        </span>
        {f.examples && !open ? <span className="mt-1 block pl-7 text-xs text-muted-foreground">{f.examples}</span> : null}
      </button>
      {open ? (
        <ul id={id} className="ob-swap mb-2 pr-[22px] pl-9">
          {top.map((m) => (
            <li key={m.id} className="flex items-baseline gap-2 py-1 text-xs">
              <span className="min-w-0">{m.name}</span>
              <span className="rc-lead" />
              <Yen n={m.yen} />
            </li>
          ))}
          {rest > 0 ? (
            <li className="flex items-baseline gap-2 py-1 text-xs text-muted-foreground">
              <span>ほか</span>
              <span className="rc-lead" />
              <Yen n={rest} />
            </li>
          ) : null}
          <li className="pt-1 text-xs">
            <a href={`${FUDOKI_ORIGIN}${base}/projects?field=${f.id}`} className="inline-flex items-center gap-1 text-brand underline-offset-4 hover:underline">
              {f.name}の事業を風土記で見る
              <ArrowRightIcon className="size-3" aria-hidden="true" />
            </a>
          </li>
        </ul>
      ) : null}
    </li>
  )
}

type Phase = 'count' | 'print'
const PRINT_AT = BEAT.done + READ_MS

function usePhase(key: string) {
  const [phase, setPhase] = React.useState<Phase>(() => (reduced() ? 'print' : 'count'))
  const [from, setFrom] = React.useState(key)
  if (from !== key) {
    setFrom(key)
    setPhase(reduced() ? 'print' : 'count')
  }
  React.useEffect(() => {
    if (reduced()) return setPhase('print')
    const t = setTimeout(() => setPhase('print'), PRINT_AT)
    return () => clearTimeout(t)
  }, [key])
  return phase
}

const easeInOut = (p: number) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2)

function useFollow(phase: Phase, printing: string | null, card: React.RefObject<HTMLElement | null>, feed: React.RefObject<HTMLElement | null>) {
  const touched = React.useRef(false)
  const raf = React.useRef(0)
  React.useEffect(() => {
    const mark = (e: Event) => {
      if (e.type === 'pointerdown' && e.target instanceof Element && e.target.closest('button, a, input, select, label')) return
      touched.current = true
      cancelAnimationFrame(raf.current)
    }
    const opts = { passive: true } as const
    const events = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const
    for (const e of events) window.addEventListener(e, mark, opts)
    return () => {
      for (const e of events) window.removeEventListener(e, mark)
      cancelAnimationFrame(raf.current)
    }
  }, [])
  React.useEffect(() => {
    if (touched.current || reduced()) return
    const vh = window.innerHeight
    const go = (to: number, ms: number, ease: (p: number) => number) => {
      const from = window.scrollY
      if (to <= from + 4) return
      cancelAnimationFrame(raf.current)
      const t0 = performance.now()
      const step = (t: number) => {
        const p = Math.min(1, (t - t0) / ms)
        window.scrollTo(0, from + (to - from) * ease(p))
        if (p < 1 && !touched.current) raf.current = requestAnimationFrame(step)
      }
      raf.current = requestAnimationFrame(step)
    }
    if (phase === 'count' && !printing && card.current) {
      const r = card.current.getBoundingClientRect()
      if (r.bottom > vh) go(window.scrollY + Math.min(r.top - 16, r.bottom - vh + 16), SCROLL_MS, easeInOut)
    }
    if (printing && feed.current) {
      const f = feed.current
      const latest = f.querySelector<HTMLElement>('[data-latest]')
      if (latest) go(window.scrollY + f.getBoundingClientRect().top + paperHeight(latest) + FEED_PAD - vh + END_ROOM, FOLLOW_MS, FOLLOW_EASE)
    }
  }, [phase, printing, card, feed])
}

const PRINT_EASE_CSS = 'cubic-bezier(0.3, 0.1, 0.45, 1)'
const END_ROOM = 160
const FOLLOW_EASE = (p: number) => (1 - Math.cos(Math.PI * p)) / 2
const FEED_PAD = 28

const paperHeight = (strip: HTMLElement) => (strip.firstElementChild as HTMLElement | null)?.offsetHeight ?? strip.scrollHeight

function Strip({ mode, joined, children }: { mode: 'grow' | 'still'; joined: boolean; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el || mode === 'still' || reduced()) return
    const a = el.animate([{ height: '0px' }, { height: `${paperHeight(el)}px` }], { duration: PRINT_MS, easing: PRINT_EASE_CSS })
    return () => a.cancel()
  }, [mode])
  return (
    <div ref={ref} data-latest className={`rc-strip${joined ? ' rc-joined' : ''}`}>
      {children}
    </div>
  )
}

const RIBBON_MARGIN = 48
const RIBBON_GAP = 40
// oxlint-disable-next-line design/color-literal
const PERFORATION = 'rgba(0, 0, 0, 0.3)'
const pictures = new Map<number, HTMLCanvasElement>()
let ribbonOff = false

const picture = async (el: HTMLElement) => (await import('./snap')).paperCanvas(el, { shade: false })

const perforations = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>()
function perforated(texture: HTMLCanvasElement, height: number) {
  let c = perforations.get(texture)
  if (c) return c
  c = document.createElement('canvas')
  c.width = texture.width
  c.height = texture.height
  const g = c.getContext('2d')!
  g.drawImage(texture, 0, 0)
  const k = texture.height / height
  g.scale(k, k)
  g.fillStyle = PERFORATION
  const w = texture.width / k
  for (let x = 3; x < w - 3; x += 7) g.fillRect(x, 0, 4, 1.5)
  perforations.set(texture, c)
  return c
}

const yenOf = (text: string) => {
  const t = text.normalize('NFKC').replace(/[,\s円]/g, '')
  return /^\d+$/.test(t) ? Number(t) : Number.NaN
}

function Count({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <label className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <input type="number" min={0} max={12} inputMode="numeric" value={value} onChange={(e) => {
          const n = e.target.valueAsNumber
          if (Number.isInteger(n) && n >= 0 && n <= 12) onChange(n)
        }} className="h-9 w-16 rounded-full bg-brand-fill px-3 text-center text-base text-brand-fill-foreground tabular-nums outline-none" />
    </label>
  )
}

function SalaryInput({ code, name, kind, on, onTax }: { code: string; name: string; kind: string; on: boolean; onTax: (tax: ResidentTax | null) => void }) {
  const [text, setText] = React.useState('')
  const [h, setH] = React.useState<Household>(STANDARD)
  const [none, setNone] = React.useState(false)
  const id = React.useId()
  const set = (patch: Partial<Household>) => setH((x) => ({ ...x, ...patch }))
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const monthly = yenOf(text)
    if (!(monthly > 0 && monthly < 100_000_000)) return
    const tax = residentTax(monthly, h, code)
    const mine = kind === '都道府県' ? tax.pref : tax.city
    setNone(mine === 0)
    onTax(mine > 0 ? tax : null)
  }
  return (
    <form onSubmit={submit} className="rm-in rm-divider mt-4 pt-4 sm:mt-5 sm:pt-5" data-snap-skip>
      <label htmlFor={id} className="block text-sm opacity-80">
        月給（額面）を入れると、あなたが{name}に払う住民税の見積もりで刷り直します
      </label>
      <div className="mt-2 flex items-center gap-2">
        <span className="flex h-12 min-w-0 flex-1 items-center gap-1 rounded-full bg-brand-fill px-4 text-brand-fill-foreground">
          <input
            id={id}
            inputMode="numeric"
            autoComplete="off"
            value={text}
            placeholder="300,000"
            onChange={(e) => setText(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-base tabular-nums outline-none placeholder:text-brand-fill-muted"
          />
          <span className="text-sm">円</span>
        </span>
        <button type="submit" className="h-12 shrink-0 rounded-full bg-brand-foreground px-5 text-sm font-medium text-brand transition-opacity hover:opacity-90">
          刷る
        </button>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer opacity-80">家族・年齢・ボーナスを変える</summary>
        <div className="mt-3 grid gap-3">
          <label className="flex items-center justify-between gap-3">
            <span>配偶者を扶養している</span>
            <input type="checkbox" checked={h.spouse} onChange={(e) => set({ spouse: e.target.checked })} className="size-5 accent-[var(--brand-fill)]" />
          </label>
          <Count label="扶養している家族（16歳以上）" value={h.dependents} onChange={(n) => set({ dependents: n })} />
          <Count label="16歳未満の子" value={h.children} onChange={(n) => set({ children: n })} />
          <label className="flex items-center justify-between gap-3">
            <span>40〜64歳</span>
            <input type="checkbox" checked={h.over40} onChange={(e) => set({ over40: e.target.checked })} className="size-5 accent-[var(--brand-fill)]" />
          </label>
          <Count label="ボーナス（年に月給の何か月分）" value={h.bonusMonths} onChange={(n) => set({ bonusMonths: n })} />
        </div>
      </details>
      <p className="mt-3 text-xs opacity-80">
        {none ? 'この月給だと住民税はかかりません。' : null}
        会社員の目安で見積もります。入れた額は保存も送信もしません。
        {on ? (
          <button type="button" onClick={() => (setText(''), setNone(false), onTax(null))} className="ml-2 underline underline-offset-4">
            1人あたりに戻す
          </button>
        ) : null}
      </p>
    </form>
  )
}

function Ribbon({ papers, waiting, onHeight, onFail, children }: { papers: Older[]; waiting: boolean; onHeight: (h: number) => void; onFail: () => void; children: React.ReactNode }) {
  const wrap = React.useRef<HTMLDivElement>(null)
  const canvas = React.useRef<HTMLCanvasElement>(null)
  const [drawn, setDrawn] = React.useState<number | null>(null)
  const fail = React.useRef(onFail)
  fail.current = onFail
  const drawnRef = React.useRef<number | null>(null)
  const list = React.useRef(papers)
  list.current = papers
  const height = React.useRef(onHeight)
  height.current = onHeight
  const kick = React.useRef(() => {})
  React.useEffect(() => kick.current(), [papers])
  React.useEffect(() => {
    if (import.meta.env.SSR) return
    let alive = true
    let raf = 0
    let stage: ReturnType<typeof import('./ribbon3d').ribbon> = null
    let resize: ResizeObserver | null = null
    const taking = new Set<number>()
    void (async () => {
      try {
        const { ribbon, TURN_R } = await import('./ribbon3d')
        if (!alive || !canvas.current) return
        stage = ribbon(canvas.current, RIBBON_MARGIN)
        if (!stage) throw new Error('WebGL が使えません')
        const print = canvas.current.parentElement!.parentElement!
        let last = ''
        const frame = () => {
          raf = 0
          const top = list.current[0]
          if (top && !pictures.has(top.r.id)) {
            const el = wrap.current?.querySelector<HTMLElement>('.rc-paper')
            if (el && !taking.has(top.r.id)) {
              taking.add(top.r.id)
              void picture(el).then(
                (c) => pictures.set(top.r.id, c),
                () => {
                  ribbonOff = true
                  fail.current()
                },
              )
            }
            raf = requestAnimationFrame(frame)
            return
          }
          const sheets = list.current.flatMap((o) => {
            const texture = pictures.get(o.r.id)
            return texture ? [{ key: String(o.r.id), texture: perforated(texture, o.height), height: o.height }] : []
          })
          const strip = print.querySelector<HTMLElement>(':scope > [data-latest]')
          const attach = strip?.offsetHeight ?? 0
          const incoming = strip ? paperHeight(strip) : (top?.height ?? 0)
          const turn = Math.max(incoming, top?.height ?? 0) + RIBBON_GAP
          const width = print.clientWidth
          const h = Math.ceil(turn + TURN_R + 8)
          const key = [sheets.map((x) => x.key).join(','), attach, turn, width].join(':')
          if (key !== last) {
            last = key
            canvas.current!.style.height = `${h}px`
            height.current(h)
            stage!.draw(sheets, attach, turn, width, width + RIBBON_MARGIN * 2, h)
          }
          if (drawnRef.current !== (top?.r.id ?? null)) {
            drawnRef.current = top?.r.id ?? null
            setDrawn(drawnRef.current)
          }
        }
        kick.current = () => {
          if (alive && !raf) raf = requestAnimationFrame(frame)
        }
        resize = new ResizeObserver(() => kick.current())
        resize.observe(print)
        frame()
      } catch {
        ribbonOff = true
        if (alive) fail.current()
      }
    })()
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      resize?.disconnect()
      stage?.dispose()
    }
  }, [])
  const top = papers[0]
  return (
    <div ref={wrap} className="rc-ribbon" aria-hidden="true" inert>
      <canvas ref={canvas} className="rc-ribbon-canvas" style={{ left: -RIBBON_MARGIN, width: `calc(100% + ${RIBBON_MARGIN * 2}px)` }} />
      {top && drawn !== top.r.id ? <div className="rc-ribbon-dom">{children}</div> : top && waiting ? <div className="rc-ribbon-dom rc-ribbon-lip">{children}</div> : null}
    </div>
  )
}

type Older = { r: Printed; height: number }

let printedId = 0

type Printed = { id: number; key: string; year: number; v: YearView; base: string; pop: number; mine: number | null }

export function ReceiptMachine({ path, name, kind, v, year, pop, base, head, onPrinted }: { onPrinted?: () => void; path: string; name: string; kind: string; v: YearView; year: number; pop: number | null; base: string; head: React.ReactNode }) {
  const settled = v.word === '決算'
  const what = `${yearName(year)}の${settled ? '決算' : '予算'}`
  const [tax, setTax] = React.useState<ResidentTax | null>(null)
  const mine = tax ? (kind === '都道府県' ? tax.pref : tax.city) : null
  const counted = `${year}:${v.total}:${mine ?? ''}`
  const feed = React.useRef<HTMLDivElement>(null)
  const [printed, setPrinted] = React.useState<Printed | null>(null)
  const [older, setOlder] = React.useState<Older[]>([])
  const [ribbonH, setRibbonH] = React.useState(0)
  const [askTax, setAskTax] = React.useState(false)
  if (printed && !askTax) setAskTax(true)
  const [seen, setSeen] = React.useState(counted)
  if (seen !== counted) {
    setSeen(counted)
    const latest = feed.current?.querySelector<HTMLElement>('[data-latest]')
    const height = latest ? paperHeight(latest) : 0
    const keep = !!pop && !reduced() && !ribbonOff
    setOlder(!keep ? [] : printed && height > 0 ? [{ r: printed, height }, ...older].slice(0, 3) : older)
    setPrinted(null)
  }
  const perTo = mine ?? (pop ? Math.round(v.total / pop) : 0)
  const receipt = pop ? perHeadParts(v.fields, v.total, pop) : null
  const card = React.useRef<HTMLElement>(null)
  const phase = usePhase(counted)
  React.useEffect(() => {
    if (phase === 'print' && pop && printed?.key !== counted) setPrinted({ id: ++printedId, key: counted, year, v, base, pop, mine })
  }, [phase, counted])
  const printing = phase === 'print' && printed?.key === counted ? counted : null
  React.useEffect(() => {
    if (import.meta.env.SSR || !printed || reduced()) return
    void import('./ribbon3d').catch(() => {})
    if (pictures.has(printed.id)) return
    const t = setTimeout(() => {
      const el = feed.current?.querySelector<HTMLElement>('[data-latest] .rc-paper')
      if (el) void picture(el).then((c) => pictures.set(printed.id, c), () => {})
    }, PRINT_MS + 100)
    return () => clearTimeout(t)
  }, [printed])
  React.useEffect(() => () => pictures.clear(), [])
  React.useEffect(() => {
    const live = new Set([printed?.id, ...older.map((o) => o.r.id)])
    for (const id of pictures.keys()) if (!live.has(id)) pictures.delete(id)
  }, [printed, older])
  useFollow(phase, printing, card, feed)
  const done = useLatest(onPrinted)
  React.useEffect(() => {
    if (phase === 'print' && !pop) return void done.current?.()
    if (!printing) return
    const reached = () => {
      const latest = feed.current?.querySelector<HTMLElement>('[data-latest]')
      return !!latest && feed.current!.getBoundingClientRect().top + paperHeight(latest) + FEED_PAD <= window.innerHeight + 4
    }
    const check = () => {
      if (!reached()) return
      stop()
      done.current?.()
    }
    const stop = () => {
      window.removeEventListener('scroll', check)
      window.removeEventListener('resize', check)
    }
    window.addEventListener('scroll', check, { passive: true })
    window.addEventListener('resize', check, { passive: true })
    const raf = requestAnimationFrame(check)
    return () => {
      cancelAnimationFrame(raf)
      stop()
    }
  }, [printing, phase, pop])
  const paper = (r: Printed) => {
    const { parts, sum } = r.mine ? { parts: apportion(r.v.fields.map((f) => f.yen), r.mine), sum: r.mine } : perHeadParts(r.v.fields, r.v.total, r.pop)
    return (
    <div className="rc-paper">
      <p className="text-center text-base font-semibold tracking-[0.3em]">{name}</p>
      <p className="mt-1 text-center text-sm text-muted-foreground">
        {reiwa(r.year)} {r.v.word === '決算' ? '決算' : '当初予算'}・{r.mine ? 'あなたの住民税の分' : '1人あたり'}
      </p>
      <ul className="rc-rule mt-4 pt-2">
        {r.v.fields.map((f, i) => (
          <FieldRow key={f.id} f={f} yen={parts[i]!} base={r.base} />
        ))}
      </ul>
      <p className="rc-rule mt-2 flex items-center justify-between pt-3">
        <span className="text-sm">{r.mine ? 'あなたの住民税の分の合計' : '1人あたりの合計'}</span>
        <Yen n={sum} className={cn(titleClass('h1'), 'text-primary')} />
      </p>
      <div className="mt-5 flex items-center justify-center gap-5">
        <Qr url={shareUrl(path, r.year)} />
        <Share url={shareUrl(path, r.year)} />
      </div>
    </div>
    )
  }
  return (
    <div className="rm">
      <section ref={card} className={`rm-card p-5 text-brand-foreground sm:p-7 ${receipt ? 'pb-12 sm:pb-14' : ''}`}>
        {head}
        <dl key={counted} className="mt-5 grid gap-4 [container-type:inline-size] sm:mt-6 sm:gap-5" style={{ '--amount-em': Math.max(amountEm(v.total), pop ? amountEm(perTo) : 0) } as React.CSSProperties}>
          <div>
            {/* oxlint-disable-next-line design/text-size, design/space-step */}
            <dt className="rm-in text-[clamp(17px,4.6vw,22px)] opacity-80" style={beat(BEAT.label1)}>{what}</dt>
            {/* oxlint-disable-next-line design/text-size, design/space-step */}
            <dd className="rm-in mt-2 text-[min(clamp(28px,8vw,60px),100cqi/var(--amount-em))] leading-none font-semibold" style={beat(BEAT.amount1)}>
              <Odometer to={v.total} delay={BEAT.amount1} />
            </dd>
          </div>
          {pop ? (
            <div className="rm-in rm-divider pt-4 sm:pt-5" style={beat(BEAT.label2)}>
              {/* oxlint-disable-next-line design/text-size, design/space-step */}
              <dt className="text-[clamp(17px,4.6vw,22px)] opacity-80">{mine ? `あなたの住民税のうち${name}の分` : '1人あたりに直すと'}</dt>
              {/* oxlint-disable-next-line design/text-size, design/space-step */}
              <dd className="rm-in mt-2 text-[min(clamp(28px,8vw,60px),100cqi/var(--amount-em))] leading-none font-semibold" style={beat(BEAT.amount2)}>
                <Odometer to={perTo} delay={BEAT.amount2} />
              </dd>
            </div>
          ) : null}
        </dl>
        {pop && askTax ? <SalaryInput code={path.slice(path.lastIndexOf('/') + 1)} name={name} kind={kind} on={!!tax} onTax={setTax} /> : null}
        {receipt ? <div className="rm-slot" aria-hidden="true" /> : null}
      </section>
      {pop ? (
        <div ref={feed} className="rc-feed" style={older.length ? { minHeight: Math.max(ribbonH, older[0]!.height) } : undefined}>
          <div className="rc-print">
            {printed ? (
              <Strip key={printed.id} mode={printed.key === printing ? 'grow' : 'still'} joined={older.length > 0}>
                {paper(printed)}
              </Strip>
            ) : null}
            {older.length ? (
              <Ribbon papers={older} waiting={!printed} onHeight={setRibbonH} onFail={() => setOlder([])}>
                {paper(older[0]!.r)}
              </Ribbon>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
