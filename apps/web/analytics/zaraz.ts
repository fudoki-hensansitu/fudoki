import { onPageScroll, pageScrollY, pageScroller } from '../nav/page-scroll'

declare global {
  interface Window {
    zaraz?: { track: (name: string, properties?: Record<string, string | number>) => unknown }
  }
}

const track = (name: string, properties: Record<string, string | number>) => void window.zaraz?.track(name, properties)

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

let installed = false
let scrolled = false

export const resetScroll = () => {
  scrolled = false
}

export function installTracking() {
  if (installed) return
  installed = true
  document.addEventListener(
    'click',
    (event) => {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
      if (!(anchor instanceof HTMLAnchorElement)) return
      const url = new URL(anchor.href, location.href)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return
      const linkText = (anchor.textContent ?? '').trim().slice(0, 100)
      if (/\.pdf$/i.test(url.pathname)) {
        const fileName = url.pathname.split('/').pop() ?? ''
        track('file_download', { file_extension: 'pdf', file_name: safeDecode(fileName), link_url: url.href, link_text: linkText })
      } else if (url.host !== location.host) {
        track('click', { link_url: url.href, link_domain: url.hostname, link_text: linkText, outbound: 'true' })
      }
    },
    { capture: true },
  )
  onPageScroll(() => {
    if (scrolled) return
    const box = pageScroller()
    const height = box ? box.scrollHeight : document.documentElement.scrollHeight
    const view = box ? box.clientHeight : innerHeight
    if (height <= view || pageScrollY() + view < height * 0.9) return
    scrolled = true
    track('scroll', { percent_scrolled: 90 })
  })
}
