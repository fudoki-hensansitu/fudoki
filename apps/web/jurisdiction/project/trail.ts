let trail: { depth: number; at: string } | null = null

if (typeof window !== 'undefined') window.addEventListener('popstate', () => void (trail = null))

const pathOf = (href: string) => new URL(href, location.href).pathname
const here = () => trail !== null && location.pathname === trail.at

export const leaveList = (href: string) => void (trail = { depth: 1, at: pathOf(href) })
export const forgetList = () => void (trail = null)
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
