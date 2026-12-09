import { ArrowRightIcon, CalendarXIcon, ChatsCircleIcon, EnvelopeSimpleIcon, GiftIcon, KeyIcon, ListBulletsIcon, ReceiptIcon, TrendUpIcon, WalletIcon } from '@phosphor-icons/react'
import type { Icon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Card, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Title, titleVariants } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { Link } from '../nav/link'
import { Logo } from '../nav/brand'
import { FEEDBACK } from '../nav/feedback'
import { DOCS, START } from '../nav/links'
import { THEME_EVENT } from '../nav/theme'
import { useEffect, useRef } from 'react'
import { CELL, LAST_PIECE, PITCH, WALL, pile } from './blocks'
import { AI_MARKS } from './ai-marks'
import { JAPAN_MAP, TOKYO_MAP } from './map.generated'

export interface LandingProps {
  towns: { code: string; name: string; prefecture: string; path: string }[]
}

const GITHUB = 'https://github.com/fudoki-hensansitu'
const WRAP = 'mx-auto w-full max-w-[1120px] px-6'
const PILL = 'h-11 rounded-full px-6 text-base'

const NODES = [
  [ChatsCircleIcon, '議会', '会議録・発言'],
  [WalletIcon, '予算', '当初・補正'],
  [ReceiptIcon, '決算', '支出済額'],
  [ListBulletsIcon, '事業評価', '指標・方向性'],
] as const

function FittingBlocks() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let still = reduce.matches
    let start = performance.now()
    let color = ''
    let accent = ''
    let built = pile(1, 1)
    let raf = 0
    let finished = false
    const gap = PITCH - CELL
    const left = (c: number) => built.x0 + c * PITCH + gap / 2
    const top = (r: number) => built.height - (r + 1) * PITCH + gap / 2
    const draw = (now: number) => {
      const t = still ? Infinity : (now - start) / 1000
      const { width, height } = canvas.getBoundingClientRect()
      ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.translate(0, height - built.height)
      ctx.fillStyle = color
      let moving = false
      for (const d of built.pieces) {
        if (t < d.start) {
          moving = true
          continue
        }
        const e = t - d.start
        const p = Math.min(1, Math.max(0, (e - d.hover) / d.drop))
        if (e < d.hover + d.drop + 0.16) moving = true
        const rows = d.cells.map(([r]) => r)
        const cols = d.cells.map(([, c]) => c)
        const mx = (left(Math.min(...cols)) + left(Math.max(...cols)) + CELL) / 2
        const my = (top(Math.max(...rows)) + top(Math.min(...rows)) + CELL) / 2
        let turned = 0
        let moved = 0
        for (const [at, kind] of d.steps) {
          const k = Math.min(1, Math.max(0, (e - at) / (kind ? 0.05 : 0.08)))
          const done = 1 - (1 - k) ** 2
          if (kind) moved += done
          else turned += done
        }
        const lift = Math.max(0, d.rise - Math.floor(Math.min(e, d.hover) / d.fall) * PITCH)
        const settle = e - d.hover - d.drop
        ctx.save()
        ctx.translate(mx + Math.sign(d.slide) * (Math.abs(d.slide) - moved) * PITCH, my - lift * (1 - p * p) + (settle > 0 && settle < 0.16 ? 2 * Math.sin((Math.PI * settle) / 0.16) : 0))
        ctx.rotate(Math.sign(d.spin) * (Math.abs(d.spin) - turned) * (Math.PI / 2))
        for (const [r, c] of d.cells) {
          const fade = p < 1 ? 0 : Math.min(1, Math.max(0, (t - built.done[r]!) / 0.5))
          if (fade >= 1) continue
          const right = d.cells.some(([r2, c2]) => r2 === r && c2 === c + 1)
          const up = d.cells.some(([r2, c2]) => r2 === r + 1 && c2 === c)
          ctx.globalAlpha = d.o * (1 - fade)
          ctx.fillRect(left(c) - mx, top(r) - my - (up ? gap : 0), CELL + (right ? gap : 0), CELL + (up ? gap : 0))
        }
        ctx.restore()
      }
      const shu = Math.min(1, Math.max(0, (t - Math.max(...built.done) - 0.4) / 0.8))
      built.done.forEach((done, r) => {
        if (t < done) return
        const k = Math.min(1, (t - done) / 0.5)
        if (k < 1) moving = true
        for (const [c0, c1, o] of built.table) {
          ctx.globalAlpha = o * k * 0.4
          ctx.beginPath()
          ctx.roundRect(left(c0), top(r), left(c1 - 1) + CELL - left(c0), CELL, 4)
          ctx.fill()
        }
        built.mark[r]!.forEach((m, c) => {
          if (!m) return
          ctx.globalAlpha = k
          ctx.beginPath()
          ctx.roundRect(left(c), top(r), CELL, CELL, 3)
          ctx.fill()
          if (m !== 2 || shu <= 0) return
          ctx.globalAlpha = shu
          ctx.fillStyle = accent
          ctx.fill()
          ctx.fillStyle = color
        })
      })
      if (shu < 1) moving = true
      finished = !moving
      raf = moving ? requestAnimationFrame(draw) : 0
    }
    const size = () => {
      const { width, height } = canvas.getBoundingClientRect()
      canvas.width = Math.round(width * devicePixelRatio)
      canvas.height = Math.round(height * devicePixelRatio)
      color = getComputedStyle(canvas).color
      accent = getComputedStyle(canvas).getPropertyValue('--shu')
      if (Math.abs(width - (built.cols - 1) * PITCH) > PITCH || height > built.height + 120) {
        built = pile(width, height)
        start = finished ? -Infinity : performance.now()
      }
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(draw)
    }
    size()
    const observer = new ResizeObserver(size)
    observer.observe(canvas)
    const onReduce = () => {
      still = reduce.matches
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(draw)
    }
    reduce.addEventListener('change', onReduce)
    const scheme = matchMedia('(prefers-color-scheme: dark)')
    scheme.addEventListener('change', size)
    window.addEventListener(THEME_EVENT, size)
    return () => {
      scheme.removeEventListener('change', size)
      window.removeEventListener(THEME_EVENT, size)
      reduce.removeEventListener('change', onReduce)
      observer.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])
  return <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full text-primary opacity-10" />
}

function Creature() {
  const u = [
    ['fill-(--shu)', 49, 0, 14, 7],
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

const LINE = 'bg-primary'

function Branch() {
  return (
    <div aria-hidden="true" className="flex w-full flex-col items-center">
      <span className={`h-5 w-0.5 ${LINE}`} />
      <div className="grid w-full grid-cols-4 gap-3">
        {NODES.map((_, i) => (
          <span key={i} className="relative h-5">
            <span className={`absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 ${LINE}`} />
            <span className={`absolute h-0.5 ${LINE} top-0 ${i === 0 ? 'left-1/2' : '-left-1.5'} ${i === NODES.length - 1 ? 'right-1/2' : '-right-1.5'}`} />
          </span>
        ))}
      </div>
    </div>
  )
}

function Flow() {
  return (
    <div className="flex flex-col items-center" role="img" aria-label="Claude・ChatGPT・Gemini・Grok から風土記を通して、議会・予算・決算・事業評価のデータに繋がる">
      <ul className="mb-3 flex justify-center gap-2">
        {AI_MARKS.map((a) => (
          <li key={a.name}>
            <span className="grid size-12 place-items-center rounded-full border border-border bg-background text-foreground">
              <svg viewBox="0 0 24 24" fillRule="evenodd" className="size-6 fill-current">
                <title>{a.name}</title>
                <path d={a.d} />
              </svg>
            </span>
          </li>
        ))}
      </ul>
      <Creature />
      <span className={`h-6 w-0.5 ${LINE}`} />
      <span className="rounded-full border-2 border-primary bg-background px-5 py-2">
        <Logo className="block h-7 w-auto text-primary" />
      </span>
      <Branch />
      <div className="grid w-full grid-cols-4 gap-3">
        {NODES.map(([Mark, name, sub]) => (
          <div key={name} className="rounded-2xl border border-border bg-background px-1 py-3 text-center sm:px-3">
            <Mark aria-hidden="true" className="mx-auto mb-1 size-5 text-muted-foreground" />
            <span className="block text-sm font-medium sm:text-base">{name}</span>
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
      <FittingBlocks />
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

function Sec({ id, title, sub, card, children }: { id?: string; title: React.ReactNode; sub?: React.ReactNode; card?: boolean; children?: React.ReactNode }) {
  return (
    <section id={id} data-reveal className={card ? 'bg-accent' : undefined}>
      <Separator />
      <div className={`${WRAP} flex flex-col items-center gap-6 py-16 text-center md:py-24`}>
        <Title data-item size="section" as="h2">{title}</Title>
        {sub ? <p data-item className="max-w-2xl text-base leading-relaxed text-muted-foreground">{sub}</p> : null}
        {children}
      </div>
    </section>
  )
}

function Pdf({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div data-pdf className={cn('h-full overflow-hidden rounded-2xl border border-border bg-background', className)}>{children}</div>
}

type Box = readonly [number, number, number, number]

const HIT = 'rounded-sm outline-2 outline-offset-2 outline-transparent transition-[outline-color] duration-300 data-on:outline-primary'

function Scan({ src, width, height, alt, spots, className }: { src: string; width: number; height: number; alt: string; spots: readonly (Box | null)[]; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <img src={src} width={width} height={height} alt={alt} loading="lazy" decoding="async" className="block h-auto w-full" />
      {spots.map((spot, i) => spot && (
        <span
          key={i}
          data-l={i}
          aria-hidden="true"
          className="absolute rounded-sm border-2 border-primary opacity-0 transition-opacity duration-300 data-on:opacity-100"
          style={{ left: `${spot[0]}%`, top: `${spot[1]}%`, width: `${spot[2]}%`, height: `${spot[3]}%` }}
        />
      ))}
    </div>
  )
}

function Data({ source, href, children }: { source: string; href?: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full flex-col rounded-2xl border border-border bg-background px-4 py-4 text-base">
      <div className="mb-3">{children}</div>
      <div data-tail className="mt-auto">
      <Separator />
      <p className="pt-3 text-xs text-muted-foreground">
        出典 →{' '}
        {href ? (
          <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
            {source}
          </a>
        ) : (
          source
        )}
      </p>
      </div>
    </div>
  )
}

const Arrow = () => <ArrowRightIcon aria-hidden="true" className="mx-auto size-6 rotate-90 self-center text-primary md:rotate-0" />

const SNAP = 'cubic-bezier(0.34, 1.36, 0.64, 1)'

function useBuild() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const pairs = [...root.querySelectorAll<HTMLElement>('[data-pair]')]
    const timers: number[] = []
    const ghosts: HTMLElement[] = []
    const wait = (ms: number, fn: () => void) => timers.push(window.setTimeout(fn, ms))
    const parts = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-r],[data-tail]')]
    const show = (el: HTMLElement) => {
      el.style.transition = ''
      el.style.opacity = ''
      el.style.translate = ''
    }
    const drop = (el: HTMLElement) => {
      el.style.transition = 'none'
      el.style.translate = '0 -10px'
      el.getBoundingClientRect()
      el.style.transition = `opacity 300ms ease-out, translate 400ms ${SNAP}`
      el.style.opacity = '1'
      el.style.translate = '0 0'
      wait(450, () => show(el))
    }
    const fly = (pair: HTMLElement, source: Element, target: HTMLElement) => {
      const box = pair.getBoundingClientRect()
      const from = source.getBoundingClientRect()
      const to = target.getBoundingClientRect()
      const frame = source.closest('[data-pdf]')?.getBoundingClientRect()
      if (frame && (from.top < frame.top || from.bottom > frame.bottom)) {
        source.removeAttribute('data-on')
        return drop(target)
      }
      const ghost = target.cloneNode(true) as HTMLElement
      for (const el of [ghost, ...ghost.querySelectorAll('[data-r],[data-on]')]) {
        el.removeAttribute('data-r')
        el.removeAttribute('data-on')
      }
      ghost.setAttribute('aria-hidden', 'true')
      ghost.classList.add('pointer-events-none', 'absolute', 'z-10', 'rounded-sm', 'bg-background', 'shadow-(--shadow-pill)')
      const scale = Math.min(1, Math.max(0.5, from.width / to.width))
      Object.assign(ghost.style, {
        left: `${to.left - box.left}px`,
        top: `${to.top - box.top}px`,
        width: `${to.width}px`,
        margin: '0',
        opacity: '1',
        translate: '',
        transformOrigin: '0 0',
        transition: 'none',
        transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})`,
      })
      pair.appendChild(ghost)
      ghosts.push(ghost)
      ghost.getBoundingClientRect()
      ghost.style.transition = `transform 500ms ${SNAP}`
      ghost.style.transform = 'none'
      wait(500, () => {
        ghost.remove()
        target.style.transition = 'none'
        target.style.opacity = '1'
        source.removeAttribute('data-on')
        wait(20, () => show(target))
      })
    }
    const build = (pair: HTMLElement) => {
      const count = pair.querySelectorAll('[data-r]').length
      let at = 0
      for (let i = 0; i < count; i += 1) {
        const target = pair.querySelector<HTMLElement>(`[data-r="${i}"]`)
        const source = pair.querySelector(`[data-l="${i}"]`)
        if (!target) continue
        if (!source) {
          wait(at, () => drop(target))
          at += 350
          continue
        }
        wait(at, () => source.setAttribute('data-on', ''))
        wait(at + 250, () => fly(pair, source, target))
        at += 900
      }
      wait(at + 100, () => pair.querySelectorAll<HTMLElement>('[data-tail]').forEach(drop))
    }
    const later = pairs.filter((pair) => pair.getBoundingClientRect().top >= innerHeight)
    later.forEach((pair) => parts(pair).forEach((el) => (el.style.opacity = '0')))
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          io.unobserve(e.target)
          wait(100, () => build(e.target as HTMLElement))
        }
      },
      { rootMargin: '0px 0px -30% 0px' },
    )
    later.forEach((el) => io.observe(el))
    return () => {
      io.disconnect()
      timers.forEach(clearTimeout)
      ghosts.forEach((g) => g.remove())
      root.querySelectorAll('[data-on]').forEach((el) => el.removeAttribute('data-on'))
      pairs.forEach((el) => parts(el).forEach(show))
    }
  }, [])
  return ref
}

function Pair({ icons, label, before, after }: { icons: Icon[]; label: string; before: React.ReactNode; after: React.ReactNode }) {
  return (
    <div data-pair data-item className="relative grid grid-cols-[minmax(0,1fr)] gap-4 py-6 md:grid-cols-[minmax(0,1fr)_2.5rem_minmax(0,1fr)]">
      <Title size="h3" as="h3" className="flex items-center gap-2 md:col-span-3">
        {icons.map((Mark, i) => <Mark key={i} aria-hidden="true" className="size-6 text-muted-foreground" />)}
        {label}
      </Title>
      {before}
      <Arrow />
      {after}
    </div>
  )
}

function Row({ k, v, wide, i }: { k: string; v: React.ReactNode; wide?: boolean; i?: number }) {
  return (
    <div data-r={i} className={cn('flex items-baseline gap-3 py-1', i === undefined ? '' : HIT)}>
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

const COUNCIL = [
  ['石川ナオミ議長', 'ただいまから本日の会議を開きます。'],
  ['石川ナオミ議長', '直ちに日程に入ります。'],
  ['石川ナオミ議長', '本五件に関し、決算特別委員長の報告を求めます。'],
  ['決算特別委員長（坂口賢一議員）', 'ただいま上程になりました認定第一号から認定第五号に至る五件につきまして、決算特別委員会での七日間にわたる審査の経過とその結果について御報告いたします。最初に、総括質疑について申し上げます。ここではまず、訪日外国人の民泊利用に伴う住民トラブルの増加を受け、都内自治体が一斉に規制強化に踏み出す中、事業者の実態調査も不十分なまま、拙速に住居専用地域での営業日数を百八十日まで緩和する条例素案を公表した区の姿勢に疑念が示されました。'],
] as const

function BeforeAfter() {
  const ref = useBuild()
  return (
    <Sec
      title={<>PDF ではなく<br />AI に最適化したデータ</>}
      sub="人にも読みづらい PDF は、AI も読み違えます。風土記は自治体の資料を項目ごとに整えて、出典つきで渡します。"
    >
      <div ref={ref} className="w-full text-left">
      <Pair
        icons={[ChatsCircleIcon]}
        label="議会"
        before={
          <Pdf className="max-h-64 md:h-0 md:max-h-none md:min-h-full">
            <div className="space-y-2 px-4 py-4 text-base leading-relaxed text-muted-foreground">
              <p>
                <span data-l={0} className={HIT}>世田谷区議会</span>　<span data-l={1} className={HIT}>令和 ８年 ９月 定例会</span>　<span data-l={2} className={HIT}>10月20日</span>-05号
              </p>
              {COUNCIL.map(([who, said], i) => (
                <p key={i}>
                  <span data-l={i < 3 ? 4 + i * 3 : undefined} className={i < 3 ? HIT : undefined}>{who}</span>　<span data-l={i < 3 ? 5 + i * 3 : undefined} className={i < 3 ? HIT : undefined}>{said}</span>
                </p>
              ))}
            </div>
          </Pdf>
        }
        after={
          <Data source="世田谷区議会 会議録 10月20日-05号">
            <Row i={0} k="議会" v="世田谷区議会" />
            <Row i={1} k="会議" v="9月定例会" />
            <Row i={2} k="日付" v="2026-10-20" />
            <Separator className="my-3" />
            <ol className="space-y-1">
              {COUNCIL.slice(0, 3).map(([who, said], i) => (
                <li key={i} data-r={3 + i * 3} className="flex gap-3">
                  <span className="text-xs text-muted-foreground">#{i + 1}</span>
                  <span className="min-w-0">
                    <span data-r={4 + i * 3} className={cn('block w-fit text-xs text-muted-foreground', HIT)}>{who}</span>
                    <span data-r={5 + i * 3} className={cn('block', HIT)}>{said}</span>
                  </span>
                </li>
              ))}
            </ol>
          </Data>
        }
      />
      <Pair
        icons={[WalletIcon, ReceiptIcon]}
        label="予算・決算"
        before={
          <div className="flex items-center justify-center">
            <Scan className="w-full max-w-sm" src="/landing/budget.webp" width={1092} height={904} alt="品川区 令和7年度予算 事項別明細書の1頁。節と説明の表に、子どもすこやか医療費助成事業【子育て応援課】2,235,004千円が並ぶ" spots={[null, null, null, null, [30.6, 76.8, 26.4, 4.2], [85.6, 76.8, 14, 4.2], [57, 76.8, 15.6, 4.2]]} />
          </div>
        }
        after={
          <Data source="品川区 令和7年度予算 事項別明細書 PDF 47頁" href="https://www.city.shinagawa.tokyo.jp/_res/projects/default_project/_page_/001/005/655/2025tousyoyosan_5.pdf#page=47">
            <p data-r={0} className="mb-2 flex gap-2 text-xs">
              <span className="rounded-full bg-primary px-2 py-1 text-primary-foreground">当初予算</span>
              <span className="rounded-full border border-border px-2 py-1 text-muted-foreground">補正後</span>
              <span className="rounded-full border border-border px-2 py-1 text-muted-foreground">決算</span>
            </p>
            <Row i={1} k="款" v="民生費" />
            <Row i={2} k="項" v="児童福祉費" />
            <Row i={3} k="目" v="子育て応援費" />
            <Row i={4} k="事業" v={<><span className="block w-fit">子どもすこやか医療費助成事業</span><span data-r={5} className={cn('mt-1 block w-fit font-semibold', HIT)}>22億3,500万円</span></>} />
            <Row i={6} k="所管" v="子育て応援課" />
          </Data>
        }
      />
      <Pair
        icons={[ListBulletsIcon]}
        label="事業評価"
        before={
          <div className="flex items-center">
            <Scan className="w-full" src="/landing/evaluation.webp" width={1200} height={664} alt="品川区 令和7年度 事務事業評価シートの1頁。居宅介護福祉用具費の予算科目と、予算現額27,138千円・決算額24,060千円・執行率88.7%の表" spots={[[14.6, 6, 18.5, 5.2], null, [22.6, 88.4, 15.6, 4.2], [37.8, 88.4, 15.6, 4.2], [83.6, 88.4, 15.8, 4.2], [40.4, 20.2, 25.6, 4.4]]} />
          </div>
        }
        after={
          <Data source="品川区 事務事業評価シート PDF 278頁" href="https://www.city.shinagawa.tokyo.jp/_res/projects/default_project/_page_/001/005/173/20240222105532_36.pdf#page=278">
            <p className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
              <span data-r={0} className={cn('font-medium', HIT)}>居宅介護福祉用具費</span>
              <span data-r={1} className="rounded-full bg-accent px-2 py-1 text-xs text-accent-foreground">継続する事業</span>
            </p>
            <Row wide i={2} k="予算" v={<span className="flex w-full max-w-56 items-center gap-3"><Bar value={100} /><span className="shrink-0">2,714万円</span></span>} />
            <Row wide i={3} k="決算" v={<span className="flex w-full max-w-56 items-center gap-3"><Bar value={89} /><span className="shrink-0">2,406万円</span></span>} />
            <p className="mt-2 flex gap-3 text-xs text-muted-foreground">
              <span data-r={4} className={HIT}>執行率 89%</span>
              <span data-r={5} className={HIT}>所管 高齢者福祉課</span>
            </p>
          </Data>
        }
      />
      </div>
    </Sec>
  )
}

const isPrefecture = (code: string) => code.slice(2, 5) === '000'

function CoverageMap({ towns }: LandingProps) {
  const byCode = new Map(towns.map((t) => [t.code, t]))
  const prefs = new Map<string, { name: string; towns: LandingProps['towns'] }>()
  for (const t of towns) {
    if (isPrefecture(t.code)) continue
    const p = prefs.get(t.code.slice(0, 2)) ?? { name: t.prefecture, towns: [] }
    p.towns.push(t)
    prefs.set(t.code.slice(0, 2), p)
  }
  const tokyo = [...TOKYO_MAP.municipalities, ...TOKYO_MAP.islands]
  const whole = (code: string) => code === '13' && tokyo.every((m) => byCode.has(m.code))
  const [ix, iy, iw, ih] = JAPAN_MAP.inset
  const [fx, fy, fw, fh] = JAPAN_MAP.focus
  const [zx, zy, zw, zh] = JAPAN_MAP.zoom
  const summary = [...prefs.entries()].map(([code, p]) => `${p.name} ${whole(code) ? 'すべての市区町村' : `${p.towns.length} 市区町村`}`).join('、')
  return (
    <figure data-item className="mt-6 flex w-full flex-col items-center gap-6">
      <svg role="img" aria-label={`収録している自治体の地図。${summary}`} viewBox={`0 0 ${JAPAN_MAP.width} ${JAPAN_MAP.height}`} className="w-full max-w-2xl">
        {JAPAN_MAP.prefectures.map((p) => {
          const hit = prefs.get(p.code)
          return <path key={p.code} d={p.d} className={hit ? 'fill-primary stroke-background' : 'fill-muted stroke-background'} opacity={hit && !whole(p.code) ? 0.4 : 1} strokeWidth={0.8} />
        })}
        <rect x={ix} y={iy} width={iw} height={ih} rx={4} className="fill-none stroke-border" />
        <rect x={fx - 3} y={fy - 3} width={fw + 6} height={fh + 6} rx={3} className="fill-none stroke-foreground" strokeWidth={0.8} />
        <path d={`M${fx + fw + 3} ${fy + fh + 3}L${zx} ${zy}`} className="fill-none stroke-foreground" strokeWidth={0.8} />
        <rect x={zx} y={zy} width={zw} height={zh} rx={6} className="fill-background stroke-foreground" strokeWidth={0.8} />
        <svg x={zx + 6} y={zy + 6} width={zw - 12} height={zh - 12} viewBox={`0 0 ${TOKYO_MAP.width} ${TOKYO_MAP.height}`}>
          {TOKYO_MAP.municipalities.map((m) => (
            <path key={m.code} d={m.d} vectorEffect="non-scaling-stroke" className={byCode.has(m.code) ? 'fill-primary stroke-background' : 'fill-muted stroke-background'} strokeWidth={0.6} />
          ))}
        </svg>
      </svg>
      <div className="flex items-center gap-6 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-2">
          <span className="size-3 rounded-sm bg-primary" aria-hidden="true" />
          すべての市区町村
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="size-3 rounded-sm bg-primary opacity-40" aria-hidden="true" />
          一部の市区町村
        </span>
      </div>
      <Link href="/" className="inline-flex items-center gap-1 text-base text-primary underline-offset-4 hover:underline">
        収録している {towns.filter((t) => !isPrefecture(t.code)).length} 市区町村を見る
        <ArrowRightIcon aria-hidden="true" className="size-4" />
      </Link>
      <figcaption className="text-xs text-muted-foreground">地図は国土数値情報（行政区域）と地球地図日本（国土地理院）を加工して作成</figcaption>
    </figure>
  )
}

function Price() {
  const points = [
    [CalendarXIcon, 'サブスクなし', '月額の契約はいりません'],
    [KeyIcon, 'キーひとつ', '登録して発行したキーで呼べます'],
    [GiftIcon, 'ベータ版は無料', 'いまはすべて無料で使えます'],
  ] as const
  return (
    <Sec id="price" card title={<>サブスク不要<br />使った量に応じて課金</>}>
      <ul className="mt-6 grid w-full max-w-3xl gap-10 sm:grid-cols-3">
        {points.map(([Icon, head, body]) => (
          <li key={head} data-item className="flex flex-col items-center gap-3">
            <span className="grid size-16 place-items-center rounded-2xl bg-background text-primary" aria-hidden="true">
              <Icon className="size-8" weight="regular" />
            </span>
            <Title size="h2" as="h3">{head}</Title>
            <p className="text-base text-muted-foreground">{body}</p>
          </li>
        ))}
      </ul>
    </Sec>
  )
}

function Coverage({ towns }: LandingProps) {
  return (
    <Sec id="coverage" title={towns.length ? `${towns.length} の自治体を収録` : '自治体を収録'} sub="東京都を中心に拡大中。リクエストをいただければ迅速に対応します。">
      {towns.length ? <CoverageMap towns={towns} /> : null}
      <div data-item>
        <Button nativeButton={false} render={<a href={FEEDBACK} target="_blank" rel="noopener noreferrer" />} className={PILL}>
          地域をリクエストする
        </Button>
      </div>
    </Sec>
  )
}

function useReveal() {
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timers: number[] = []
    const items = [...document.querySelectorAll<HTMLElement>('[data-reveal] [data-item]')].filter(
      (el) => el.getBoundingClientRect().top >= innerHeight,
    )
    const io = new IntersectionObserver(
      (entries) => {
        const shown = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
        shown.sort((a, b) => items.indexOf(a) - items.indexOf(b))
        shown.forEach((el, i) => {
          io.unobserve(el)
          const delay = i * 80
          el.style.transition = `opacity 450ms ease-out ${delay}ms, translate 450ms cubic-bezier(0.23, 1, 0.32, 1) ${delay}ms`
          el.style.opacity = ''
          el.style.translate = ''
          timers.push(window.setTimeout(() => (el.style.transition = ''), delay + 500))
        })
      },
      { rootMargin: '0px 0px -10% 0px' },
    )
    for (const el of items) {
      el.style.opacity = '0'
      el.style.translate = '0 16px'
      io.observe(el)
    }
    return () => {
      io.disconnect()
      timers.forEach(clearTimeout)
      for (const el of items) {
        el.style.transition = ''
        el.style.opacity = ''
        el.style.translate = ''
      }
    }
  }, [])
}

function Connect() {
  const ways = [
    ['MCP', 'Claude や ChatGPT に、MCP サーバーとして足す', `${DOCS}/mcp`],
    ['REST', '自分のコードから、JSON で呼ぶ', `${DOCS}/rest`],
  ] as const
  return (
    <Sec id="connect" title="繋ぎ方は、2つ">
      <div className="grid w-full max-w-4xl gap-4 text-left md:grid-cols-2">
        {ways.map(([name, sub, href]) => (
          <div key={name} data-item>
            <Card interactive render={<a href={href} />} className="h-full flex-row items-start justify-between gap-4 px-6 py-6">
              <span className="min-w-0">
                <CardTitle>{name}</CardTitle>
                <span className="mt-2 block text-base text-muted-foreground">{sub}</span>
              </span>
              <ArrowRightIcon aria-hidden="true" className="mt-1 size-5 shrink-0 text-primary" />
            </Card>
          </div>
        ))}
      </div>
      <p data-item className="text-base text-muted-foreground">うまく繋がらないときは、無料でお手伝いします。</p>
      <div data-item>
        <Button variant="outline" nativeButton={false} render={<a href="mailto:support@fudoki.dev" />} className={PILL}>
          <EnvelopeSimpleIcon aria-hidden="true" />
          相談する
        </Button>
      </div>
    </Sec>
  )
}

const SPEND = [
  ['民生費', 0.38],
  ['総務費', 0.15],
  ['教育費', 0.13],
  ['土木費', 0.1],
  ['その他', 0.24],
] as const

function SankeyCover() {
  const top = 24
  const tall = 124
  const gap = 6
  const right = tall - gap * (SPEND.length - 1)
  let from = top
  let to = top
  const rows = SPEND.map(([name, share]) => {
    const h = share * tall
    const r = share * right
    const row = { name, share, y0: from, y1: to, h, r }
    from += h
    to += r + gap
    return row
  })
  return (
    <svg aria-hidden="true" viewBox="0 0 320 180" className="size-full font-sans">
      <text x={24} y={16} className="fill-muted-foreground" fontSize={11}>歳出</text>
      <rect x={24} y={top} width={8} height={tall} rx={2} className="fill-primary" />
      {rows.map((row) => (
        <g key={row.name}>
          <path d={`M32 ${row.y0}C116 ${row.y0},116 ${row.y1},200 ${row.y1}L200 ${row.y1 + row.r}C116 ${row.y1 + row.r},116 ${row.y0 + row.h},32 ${row.y0 + row.h}Z`} className="fill-(--shade-2)" />
          <rect x={200} y={row.y1} width={8} height={row.r} rx={2} className="fill-primary" />
          <text x={216} y={row.y1 + row.r / 2 + 4} className="fill-foreground" fontSize={11}>{row.name}</text>
          <text x={296} y={row.y1 + row.r / 2 + 4} textAnchor="end" className="fill-primary font-semibold tabular-nums" fontSize={10}>{Math.round(row.share * 100)}%</text>
        </g>
      ))}
    </svg>
  )
}

function TopicCover() {
  return (
    <span className="flex size-full items-center justify-center p-4">
      <span className="flex w-full flex-col gap-1 rounded-lg border border-border bg-background px-4 py-3">
        <span className="inline-flex items-center gap-1 text-xs font-medium text-primary"><TrendUpIcon className="size-3" aria-hidden="true" />急上昇</span>
        <span className="text-sm font-medium">放課後の子どもの居場所</span>
        <span className="line-clamp-1 text-xs text-muted-foreground">学童クラブの待機と、居場所の広げ方</span>
        <span className="mt-1 flex items-end gap-2" aria-hidden="true">
          {[8, 14, 24].map((h, i) => <span key={i} className="w-5 rounded-t-sm bg-primary" style={{ height: h }} />)}
          <span className="ml-auto grid grid-cols-8 gap-1">
            {Array.from({ length: 16 }, (_, i) => <span key={i} className={i < 9 ? 'size-1.5 rounded-full bg-primary' : 'size-1.5 rounded-full bg-muted'} />)}
          </span>
        </span>
      </span>
    </span>
  )
}

function Apps() {
  const apps = [
    { name: '風土記 町の家計簿', sub: 'まちの予算と決算を、事業の単位まで見る。', href: '/', cover: <SankeyCover /> },
    { name: '風土記 地方議会', sub: '議会で何が話されたかを、論点ごとに読む。', href: '/', cover: <TopicCover /> },
  ]
  return (
    <Sec id="apps" card title="風土記のアプリ" sub="同じデータから作ったアプリを、誰でも使えるように公開しています。">
      <ul className="mx-auto grid w-full max-w-3xl gap-4 text-left sm:grid-cols-2">
        {apps.map((a) => (
          <li key={a.name} data-item>
            <Card interactive render={<Link href={a.href} />} className="h-full px-4 hover:border-border hover:bg-background">
              <span className="flex aspect-video items-center justify-center overflow-hidden rounded-lg bg-muted">
                {a.cover}
              </span>
              <CardTitle className="flex items-center gap-2">
                {a.name}
              </CardTitle>
              <p className="text-base text-muted-foreground">{a.sub}</p>
              <span className="inline-flex items-center gap-1 text-sm text-primary">開く<ArrowRightIcon aria-hidden="true" className="size-4" /></span>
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
      <rect x={lx} y={ly} width={lw} height={lh} rx={3} className="fill-(--shu)" />
    </svg>
  )
}

function Cta() {
  return (
    <section id="start" data-reveal className="relative overflow-hidden">
      <Separator className="relative" />
      <Wall />
      <div className={`${WRAP} relative flex flex-col items-center pt-28 pb-80 text-center`}>
        <Title data-item size="section">AI とデータを繋ぎましょう</Title>
        <div data-item className="mt-10">
          <Button nativeButton={false} render={<a href={START} />} className={cn(titleVariants({ size: 'h3' }), "h-16 gap-3 rounded-full px-12 [&_svg:not([class*='size-'])]:size-6")}>
            はじめる
            <ArrowRightIcon aria-hidden="true" />
          </Button>
        </div>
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
    <footer>
      <Separator />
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
  useReveal()
  return (
    <>
      <main>
        <Hero />
        <BeforeAfter />
        <Price />
        <Coverage towns={towns} />
        <Connect />
        <Apps />
        <Cta />
      </main>
      <LandingFooter />
    </>
  )
}
