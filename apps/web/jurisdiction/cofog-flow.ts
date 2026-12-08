import { COFOG_GROUPS } from '@fudoki/fiscal/cofog-master'
import { frameOf, OTHER_FRAME } from './domains'
import type { Drill, Moku } from './types'

const sumYen = (lines: { yen: number; amountMissing?: true }[]) => lines.reduce((s, l) => s + (l.amountMissing ? 0 : l.yen), 0)
const partial = (lines: { amountMissing?: true }[]) => (lines.some((l) => l.amountMissing) ? { amountMissing: true as const } : {})
const byYen = (a: { yen: number }, b: { yen: number }) => b.yen - a.yen

function cofogGroupName(group: string) {
  if (!group) return '分類を決められない支出'
  if (!group.includes('.')) return '未分類'
  return COFOG_GROUPS[group] ?? `COFOG ${group}`
}

export function cofogFlowOf(moku: Moku[], withMoku = true): Drill[] {
  const divisions = new Map<string, Map<string, Moku[]>>()
  for (const m of moku) {
    const [division = '', group] = m.cofog?.split('.') ?? []
    const key = group ? `${division}.${group}` : division
    const byGroup = divisions.get(division) ?? new Map<string, Moku[]>()
    byGroup.set(key, [...(byGroup.get(key) ?? []), m])
    divisions.set(division, byGroup)
  }
  return [...divisions].map(([division, byGroup]) => {
    const kou = [...byGroup].map(([group, list]) => {
      const lines = [...list].sort(byYen)
      return { id: `cofog-${group || 'none'}-g`, name: cofogGroupName(group), yen: sumYen(lines), ...partial(lines), moku: withMoku ? lines : [] }
    }).sort((a, b) => Number(!a.id.includes('.')) - Number(!b.id.includes('.')) || b.yen - a.yen)
    const kan = { id: `cofog-${division || 'none'}`, name: (division ? frameOf(division) : OTHER_FRAME)?.name ?? `COFOG ${division}`, yen: kou.reduce((sum, k) => sum + k.yen, 0), ...partial(kou) }
    return { kan, kou }
  }).sort((a, b) => Number(a.kan.id === 'cofog-none') - Number(b.kan.id === 'cofog-none') || b.kan.yen - a.kan.yen)
}

export const cofogFlowOfDrills = (drills: Drill[], loose: Moku[] = []) => cofogFlowOf([...drills.flatMap((d) => d.kou.flatMap((k) => k.moku)), ...loose])
