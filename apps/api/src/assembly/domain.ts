// 会議録の集約: 本会議・委員会の1回（会議）と、その発言を印字のまま持つ。取り込みは pipeline/assembly/ingest.py（ADR 0054）。
// 会議録は公開の REST・MCP でそのまま配る（ADR 0058）。論点は web の D1 にある（ADR 0059）。
/** 会議の種類（dbt の accepted_values と同じ。model.test.ts が照合する） */
export const MEETING_KINDS = ['plenary', 'budget', 'settlement', 'committee', 'special', 'steering'] as const
/** 話し手の種類 */
export const SPEAKER_KINDS = ['member', 'chair', 'official', 'other'] as const
