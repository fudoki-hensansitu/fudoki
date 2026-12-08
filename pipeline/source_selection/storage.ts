import type { SourceTarget } from './schema'

export const ARCHIVE_BUCKET = 'fudoki-inputs' as const

export function originObjectSlot(target: SourceTarget): string {
  const kind = target.document_kind === 'supplementary' ? `supplementary-${target.amendment_number}` : target.document_kind
  return `fiscal/source-selection/${target.jurisdiction}/${target.fiscal_year}/${kind}`
}

export function originObjectKey(target: SourceTarget, format: 'csv' | 'pdf', index?: number): string {
  return index === undefined ? `${originObjectSlot(target)}.${format}` : `${originObjectSlot(target)}-${index}.${format}`
}

export function evaluationObjectSlot(target: Extract<SourceTarget, { document_kind: 'settlement' }>): string {
  return `fiscal/source-selection/${target.jurisdiction}/${target.fiscal_year}/evaluation-${target.document_kind}`
}

export function evaluationObjectKey(target: Extract<SourceTarget, { document_kind: 'settlement' }>, format: 'csv' | 'pdf', index?: number): string {
  return index === undefined ? `${evaluationObjectSlot(target)}.${format}` : `${evaluationObjectSlot(target)}-${index}.${format}`
}

