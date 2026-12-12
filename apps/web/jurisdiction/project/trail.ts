let depth = 0

if (typeof window !== 'undefined') window.addEventListener('popstate', () => void (depth = 0))

export const leaveList = () => void (depth = 1)
export const stepInto = () => void (depth && depth++)
export function backToList(fallback: () => void) {
  if (!depth) return fallback()
  const n = depth
  depth = 0
  history.go(-n)
}
