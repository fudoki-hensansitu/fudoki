export function withUnits(yen: number): string {
  const units = ['', '万', '億', '兆']
  let n = Math.max(0, Math.floor(yen))
  const parts: string[] = []
  for (let i = 0; n > 0 && i < units.length; i++) {
    const g = i === units.length - 1 ? n : n % 10000
    if (g) parts.unshift(`${g.toLocaleString('ja-JP')}${units[i]}`)
    n = i === units.length - 1 ? 0 : Math.floor(n / 10000)
  }
  return parts.join('') || '0'
}
