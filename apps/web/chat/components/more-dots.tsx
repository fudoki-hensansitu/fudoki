import * as React from 'react'

function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const y = getComputedStyle(p).overflowY
    if (y === 'auto' || y === 'scroll') return p
  }
  return null
}

export function MoreDots({ onVisible }: { onVisible: () => void }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const latest = React.useRef(onVisible)
  latest.current = onVisible
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    const root = scrollParent(el)
    const io = new IntersectionObserver(([e]) => e!.isIntersecting && latest.current(), { root, rootMargin: root ? '100% 0px' : '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  return (
    <div ref={ref} className="flex justify-center gap-2 py-5" aria-hidden="true">
      {[0, 1, 2].map((i) => <span key={i} className="app-dot size-1.5 rounded-full bg-border" style={{ animationDelay: `${i * 150}ms` }} />)}
    </div>
  )
}
