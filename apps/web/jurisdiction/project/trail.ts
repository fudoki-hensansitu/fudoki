import { TAB_SLUGS } from '../types'

let trail: { depth: number; at: string } | null = null
let list: { town: string; href: string } | null = null

if (typeof window !== 'undefined') window.addEventListener('popstate', () => void (trail = null))

const pathOf = (href: string) => new URL(href, location.href).pathname
const here = () => trail !== null && location.pathname === trail.at

export function leaveList(town: string, href: string) {
  list = { town, href: location.pathname + location.search }
  trail = { depth: 1, at: pathOf(href) }
}
export const listHref = (town: string) => (list?.town === town ? list.href : `${town}/${TAB_SLUGS.projects}`)
export function forgetList() {
  trail = null
  list = null
}
export const stepInto = (href: string) => void (trail = here() ? { depth: trail!.depth + 1, at: pathOf(href) } : null)
export function backToList(fallback: () => void) {
  if (!here()) {
    trail = null
    return fallback()
  }
  const n = trail!.depth
  trail = null
  history.go(-n)
}
