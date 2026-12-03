// 会議録の集約: 本会議・委員会の1回（会議）と、その発言を印字のまま持つ。取り込みは pipeline/assembly/ingest.py（ADR 0054）。
// 会議録は公開の REST・MCP でそのまま配る（ADR 0058）。論点の集約 topic も読む。
import { z } from 'zod'

/** 発言。話し手は印字を役職と名前に分けたもの */
export const Speech = z.strictObject({
  seq: z.int().describe('会議の中の発言の番号'),
  role: z.string().describe('議員は「議員」、区側は印字の役職。分けられないときは印字のまま'),
  name: z.string().nullable().describe('議員はフルネーム、区側は姓。分けられないときは空'),
  body: z.string().describe('発言の全文（会議録の印字のまま）'),
})
export type Speech = z.infer<typeof Speech>

/** 会議の種類（dbt の accepted_values と同じ。model.test.ts が照合する） */
export const MEETING_KINDS = ['plenary', 'budget', 'settlement', 'committee', 'special', 'steering'] as const
/** 話し手の種類 */
export const SPEAKER_KINDS = ['member', 'chair', 'official', 'other'] as const
export type SpeakerKind = (typeof SPEAKER_KINDS)[number]

/** 4月〜翌3月の年度（2025 は R7） */
export function fiscalYearOf(heldOn: string): number {
  const y = Number(heldOn.slice(0, 4))
  return Number(heldOn.slice(5, 7)) >= 4 ? y : y - 1
}

const MEMBER_SUFFIX = /(?:副委員長|委員長|副議長|議長|委員|議員|君)$/

/**
 * 印字の話し手を役職と名前に分ける。
 * - 議員は本会議の「六番（白須夏議員）」も委員会の「小栗委員」も役職を「議員」にそろえ、名前はフルネーム（無ければ印字から呼び方を外したもの）。
 * - 区側は本会議の「区長（山本泰人君）」なら括弧の外が役職・中が名前。委員会の「平川地域振興課長」は、本会議に出た役職（roles）で末尾が一致するものを役職、残りを姓にする。
 * - 分けられないときは印字のまま役職に入れる。
 */
export function speakerOf(label: string, kind: SpeakerKind, memberName: string | null, roles: readonly string[] = []): { role: string; name: string | null } {
  const paren = label.match(/^(.*?)[（(](.+?)[）)]$/)
  if (kind === 'member') {
    const raw = (paren ? paren[2]! : label).replace(MEMBER_SUFFIX, '').trim()
    return { role: '議員', name: memberName ?? (raw || null) }
  }
  if (kind !== 'official') return { role: label, name: null }
  if (paren) return { role: paren[1]!.trim(), name: paren[2]!.replace(/君$/, '').trim() || null }
  const role = [...roles].sort((a, b) => b.length - a.length).find((r) => label.endsWith(r) && label.length > r.length)
  return role ? { role, name: label.slice(0, label.length - role.length) } : { role: label, name: null }
}

/** 本会議の区側の印字「役職（姓名君）」から役職を取る */
export function roleOf(plenaryLabel: string): string | null {
  const m = plenaryLabel.match(/^(.+?)[（(].+[）)]$/)
  return m ? m[1]!.trim() : null
}
