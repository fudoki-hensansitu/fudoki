const SIDE_PANEL = 'data-side-panel'

export const pageScroller = (): HTMLElement | null =>
  document.documentElement.hasAttribute(SIDE_PANEL) ? document.querySelector<HTMLElement>('.site-main') : null

export const pageScrollY = () => pageScroller()?.scrollTop ?? window.scrollY

export const scrollPageTo = (options: ScrollToOptions) => (pageScroller() ?? window).scrollTo(options)

export const scrollPageBy = (options: ScrollToOptions) => (pageScroller() ?? window).scrollBy(options)

export function onPageScroll(listener: () => void) {
  const handle = (e: Event) => {
    const t = e.target
    if (t === document || (t instanceof Element && t.classList.contains('site-main'))) listener()
  }
  document.addEventListener('scroll', handle, { capture: true, passive: true })
  return () => document.removeEventListener('scroll', handle, { capture: true })
}

const reserved = new Map<string, number>()

export function setSidePanel(owner: string, width: number) {
  reserved.delete(owner)
  if (width > 0) reserved.set(owner, width)
  applySidePanel([...reserved.values()].at(-1) ?? 0)
}

function applySidePanel(width: number) {
  const root = document.documentElement
  const on = width > 0
  if (on === root.hasAttribute(SIDE_PANEL)) {
    if (on) root.style.setProperty('--side-panel', `${width}px`)
    return
  }
  const y = pageScrollY()
  if (on) {
    root.style.setProperty('--side-panel', `${width}px`)
    root.setAttribute(SIDE_PANEL, '')
    pageScroller()?.scrollTo({ top: y })
  } else {
    root.removeAttribute(SIDE_PANEL)
    root.style.removeProperty('--side-panel')
    window.scrollTo({ top: y })
  }
}
