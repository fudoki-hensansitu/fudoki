import { z } from 'zod'
import { ARCHIVE_BUCKET, evaluationObjectKey, evaluationObjectSlot, originObjectKey, originObjectSlot } from './storage'

const nonEmptyString = z.string().min(1).refine(value => value.trim().length > 0, { message: 'Blank text is not allowed' })
const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/)

export const accountSchema = z.enum([
  '一般会計',
  '国民健康保険特別会計',
  '介護保険特別会計',
  '後期高齢者医療特別会計',
]).or(z.string().trim().min(1).refine(value => !/未確認|各会計/.test(value)))
export type Account = z.infer<typeof accountSchema>

export const pdfTypeSchema = z.enum(['text', 'scan'])
export type PdfType = z.infer<typeof pdfTypeSchema>

const targetFields = {
  jurisdiction: z.string().regex(/^\d{6}$/),
  fiscal_year: z.number().int().positive(),
}

const settlementTargetSchema = z.object({ ...targetFields, document_kind: z.literal('settlement') }).strict()

export const sourceTargetSchema = z.discriminatedUnion('document_kind', [
  z.object({ ...targetFields, document_kind: z.literal('initial') }).strict(),
  z.object({ ...targetFields, document_kind: z.literal('supplementary'), amendment_number: z.number().int().positive() }).strict(),
  settlementTargetSchema,
])
export type SourceTarget = z.infer<typeof sourceTargetSchema>

const candidateFields = {
  id: nonEmptyString,
  title: nonEmptyString,
  landing_url: z.httpUrl(),
  inspected_at: z.iso.datetime({ offset: true }),
}

export const pageRangeSchema = z.object({
  start: z.number().int().positive(),
  end: z.number().int().positive(),
}).strict().refine(range => range.start <= range.end, { message: 'Page range start exceeds end' })
export type PageRange = z.infer<typeof pageRangeSchema>

export const pdfScopeSchema = z.array(pageRangeSchema).min(1).refine(
  ranges => ranges.every((range, index) => index === 0 || range.start > ranges[index - 1]!.end),
  { message: 'Page ranges must be ascending and non-overlapping' },
)

const contentFields = {
  account: accountSchema,
  direction: z.enum(['expenditure', 'revenue']),
}
const uniqueContents = (items: { account: string; direction: string }[]) =>
  new Set(items.map(item => JSON.stringify([item.account, item.direction]))).size === items.length

export const csvScopeSchema = z.array(z.object(contentFields).strict()).min(1)
  .refine(uniqueContents, { message: 'Duplicate file content' })

export const pdfContentsSchema = z.array(z.object({
  ...contentFields,
  pages: pdfScopeSchema,
}).strict()).min(1).refine(uniqueContents, { message: 'Duplicate file content' })

const fileFields = {
  download_url: z.httpUrl(),
  sha256: sha256Schema.nullable(),
}

export const sourceFileSchema = z.discriminatedUnion('format', [
  z.object({ ...fileFields, format: z.literal('csv'), scope: csvScopeSchema.nullable() }).strict(),
  z.object({ ...fileFields, format: z.literal('pdf'), pdf_type: pdfTypeSchema, scope: pdfContentsSchema.nullable() }).strict(),
])
export type SourceFile = z.infer<typeof sourceFileSchema>

function rejectDuplicateFiles(candidate: { files: { download_url: string; sha256: string | null }[] }, ctx: z.RefinementCtx) {
  const urls = new Set<string>()
  const hashes = new Set<string>()
  for (const [index, file] of candidate.files.entries()) {
    if (urls.has(file.download_url) || (file.sha256 !== null && hashes.has(file.sha256))) {
      ctx.addIssue({ code: 'custom', path: ['files', index], message: 'Duplicate candidate file' })
    }
    urls.add(file.download_url)
    if (file.sha256 !== null) hashes.add(file.sha256)
  }
}

export const sourceCandidateSchema = z.object({
  ...candidateFields,
  files: z.array(sourceFileSchema).min(1),
}).strict().superRefine(rejectDuplicateFiles)
export type SourceCandidate = z.infer<typeof sourceCandidateSchema>

export const unresolvedCandidatesSchema = z.array(z.object({
  candidate: sourceCandidateSchema,
  missing: z.array(z.enum(['fiscal_year', 'document_kind', 'amendment_number'])).min(1)
    .refine(fields => new Set(fields).size === fields.length, { message: 'Missing fields must be unique' }),
  reason: nonEmptyString,
}).strict()).superRefine((records, ctx) => {
  const seen = new Set<string>()
  for (const [index, record] of records.entries()) {
    const key = record.candidate.id
    if (seen.has(key)) ctx.addIssue({ code: 'custom', path: [index, 'candidate', 'id'], message: 'Duplicate unresolved candidate' })
    seen.add(key)
  }
})
export type UnresolvedCandidate = z.infer<typeof unresolvedCandidatesSchema>[number]

export const archivedOriginSchema = z.object({
  bucket: z.literal(ARCHIVE_BUCKET),
  candidate_id: nonEmptyString,
  files: z.array(z.object({
    key: nonEmptyString,
    sha256: sha256Schema,
    final_url: z.httpUrl(),
  }).strict()).min(1),
  archived_at: z.iso.datetime({ offset: true }),
}).strict()
export type ArchivedOrigin = z.infer<typeof archivedOriginSchema>

const selectionFields = {
  target: sourceTargetSchema,
  candidates: z.array(sourceCandidateSchema),
  reason: nonEmptyString,
}

function checkArchive(
  ctx: z.RefinementCtx,
  path: (string | number)[],
  selected: { id: string; files: { format: 'csv' | 'pdf'; sha256: string | null }[] } | undefined,
  receipt: ArchivedOrigin,
  slot: string,
  singleKey: (format: 'csv' | 'pdf') => string,
) {
  if (!selected || receipt.candidate_id !== selected.id || receipt.files.length !== selected.files.length) {
    ctx.addIssue({ code: 'custom', path, message: 'Archive differs from the selected candidate' })
    return
  }
  const keys = new Set<string>()
  for (const [fileIndex, file] of selected.files.entries()) {
    const saved = receipt.files[fileIndex]!
    const numberedPrefix = slot + '-'
    const suffix = saved.key.startsWith(numberedPrefix) ? saved.key.slice(numberedPrefix.length) : ''
    const numbered = /^[1-9]\d*\.(csv|pdf)$/.test(suffix) && suffix.endsWith(`.${file.format}`)
    const single = saved.key === singleKey(file.format)
    if ((!single && !numbered) || saved.sha256 !== file.sha256 || keys.has(saved.key)) {
      ctx.addIssue({ code: 'custom', path: [...path, 'files', fileIndex], message: 'Archive differs from the selected target or file' })
    }
    keys.add(saved.key)
  }
}

export const sourceSelectionSchema = z.union([
  z.object({ ...selectionFields, selected_candidate_id: z.null(), archive: z.null() }).strict(),
  z.object({ ...selectionFields, candidates: z.array(sourceCandidateSchema).length(1), selected_candidate_id: nonEmptyString, archive: archivedOriginSchema.nullable() }).strict(),
])
export type SourceSelection = z.infer<typeof sourceSelectionSchema>

export const sourceSelectionsSchema = z.array(sourceSelectionSchema).superRefine((selections, ctx) => {
  const targets = new Set<string>()
  for (const [index, selection] of selections.entries()) {
    const key = targetKey(selection.target)
    if (targets.has(key)) ctx.addIssue({ code: 'custom', path: [index, 'target'], message: 'Duplicate target' })
    targets.add(key)
    const ids = selection.candidates.map(candidate => candidate.id)
    if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: [index, 'candidates'], message: 'Duplicate candidate ID' })
    if (selection.selected_candidate_id !== null && !ids.includes(selection.selected_candidate_id)) {
      ctx.addIssue({ code: 'custom', path: [index, 'selected_candidate_id'], message: 'Selected candidate is missing' })
    }
    const selectedIndex = selection.candidates.findIndex(candidate => candidate.id === selection.selected_candidate_id)
    const selected = selection.candidates[selectedIndex]
    for (const [fileIndex, file] of (selected?.files ?? []).entries()) {
      if (file.sha256 === null) {
        ctx.addIssue({ code: 'custom', path: [index, 'candidates', selectedIndex, 'files', fileIndex, 'sha256'], message: 'Selected file needs inspected byte identity' })
      }
      if (file.scope === null) {
        ctx.addIssue({ code: 'custom', path: [index, 'candidates', selectedIndex, 'files', fileIndex, 'scope'], message: 'Selected file needs an ingestion content scope' })
      }
    }
    if (selection.archive) {
      checkArchive(ctx, [index, 'archive'], selected, selection.archive, originObjectSlot(selection.target), format => originObjectKey(selection.target, format))
    }
  }
})

const evaluationPdfSchema = z.object({
  ...fileFields,
  format: z.literal('pdf'),
  pdf_type: pdfTypeSchema,
  pages: pdfScopeSchema.nullable(),
}).strict()

export const powerBiAcquisitionSchema = z.object({
  type: z.literal('powerbi'),
  table: nonEmptyString,
  columns: z.array(nonEmptyString).min(1),
  order_by: z.array(nonEmptyString).min(1),
}).strict().superRefine((acquisition, ctx) => {
  if (new Set(acquisition.columns).size !== acquisition.columns.length) {
    ctx.addIssue({ code: 'custom', path: ['columns'], message: 'Duplicate column' })
  }
  if (new Set(acquisition.order_by).size !== acquisition.order_by.length || acquisition.order_by.some(column => !acquisition.columns.includes(column))) {
    ctx.addIssue({ code: 'custom', path: ['order_by'], message: 'order_by must be unique columns among columns' })
  }
})
export type PowerBiAcquisition = z.infer<typeof powerBiAcquisitionSchema>

const evaluationPowerBiCsvSchema = z.object({
  ...fileFields,
  format: z.literal('csv'),
  acquisition: powerBiAcquisitionSchema,
}).strict()

export const evaluationFileSchema = z.discriminatedUnion('format', [evaluationPdfSchema, evaluationPowerBiCsvSchema])
export type EvaluationFile = z.infer<typeof evaluationFileSchema>

export const evaluationCandidateSchema = z.object({
  ...candidateFields,
  files: z.array(evaluationFileSchema).min(1),
}).strict().superRefine(rejectDuplicateFiles)
export type EvaluationCandidate = z.infer<typeof evaluationCandidateSchema>

export const evaluationSelectionSchema = z.object({
  target: settlementTargetSchema,
  candidates: z.array(evaluationCandidateSchema),
  selected_candidate_id: nonEmptyString.nullable(),
  archive: archivedOriginSchema.nullable(),
  reason: nonEmptyString,
}).strict()
export type EvaluationSelection = z.infer<typeof evaluationSelectionSchema>

function refineDocumentSelections<T extends SourceTarget>(slot: (target: T) => string, key: (target: T, format: 'csv' | 'pdf') => string) {
  return (selections: { target: T; candidates: { id: string; files: { sha256: string | null; download_url: string; format: 'csv' | 'pdf' }[] }[]; selected_candidate_id: string | null; archive: ArchivedOrigin | null }[], ctx: z.RefinementCtx) => {
    const targets = new Set<string>()
    for (const [index, selection] of selections.entries()) {
      const targetId = targetKey(selection.target)
      if (targets.has(targetId)) ctx.addIssue({ code: 'custom', path: [index, 'target'], message: 'Duplicate target' })
      targets.add(targetId)
      const ids = selection.candidates.map(candidate => candidate.id)
      if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: [index, 'candidates'], message: 'Duplicate candidate ID' })
      if (selection.selected_candidate_id === null) {
        if (selection.archive) ctx.addIssue({ code: 'custom', path: [index, 'archive'], message: 'Unselected target cannot have an archive' })
        continue
      }
      const selectedIndex = ids.indexOf(selection.selected_candidate_id)
      if (selectedIndex < 0) {
        ctx.addIssue({ code: 'custom', path: [index, 'selected_candidate_id'], message: 'Selected candidate is missing' })
        continue
      }
      if (selection.candidates.length !== 1) ctx.addIssue({ code: 'custom', path: [index, 'candidates'], message: 'Selected target keeps one candidate' })
      for (const [fileIndex, file] of selection.candidates[selectedIndex]!.files.entries()) {
        if (file.sha256 === null) {
          ctx.addIssue({ code: 'custom', path: [index, 'candidates', selectedIndex, 'files', fileIndex, 'sha256'], message: 'Selected file needs inspected byte identity' })
        }
      }
      if (selection.archive) {
        checkArchive(ctx, [index, 'archive'], selection.candidates[selectedIndex], selection.archive, slot(selection.target), format => key(selection.target, format))
      }
    }
  }
}

export const evaluationSelectionsSchema = z.array(evaluationSelectionSchema).superRefine(refineDocumentSelections(evaluationObjectSlot, evaluationObjectKey))

export function targetKey(target: SourceTarget): string {
  return JSON.stringify([
    target.jurisdiction, target.fiscal_year, target.document_kind,
    target.document_kind === 'supplementary' ? target.amendment_number : null,
  ])
}

const minutesFields = {
  inspected_at: z.iso.datetime({ offset: true }),
  reason: nonEmptyString,
}

export const minutesSelectionSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('selected'), url: z.httpUrl(), since: z.number().int().min(2019), ...minutesFields }).strict(),
  z.object({ status: z.literal('excluded'), url: z.httpUrl().nullable(), ...minutesFields }).strict(),
])
export type MinutesSelection = z.infer<typeof minutesSelectionSchema>

export const minutesRowSchema = z.object({
  local_id: nonEmptyString,
  url: z.httpUrl().refine(url => !new URL(url).searchParams.has('Code'), { message: 'Session code in the URL' }),
  sha: z.string().regex(/^[a-f0-9]{16}$/),
}).strict()
export type MinutesRow = z.infer<typeof minutesRowSchema>

export const minutesRowsSchema = z.array(minutesRowSchema).superRefine((rows, ctx) => {
  for (const [index, row] of rows.entries()) {
    if (index > 0 && rows[index - 1]!.local_id >= row.local_id) {
      ctx.addIssue({ code: 'custom', path: [index, 'local_id'], message: 'Rows must be sorted by local_id without duplicates' })
    }
  }
})

export const jurisdictionSelectionsSchema = z.object({
  jurisdiction: z.string().regex(/^\d{6}$/),
  name: nonEmptyString,
  official_url: z.httpUrl(),
  selections: sourceSelectionsSchema,
  unresolved_candidates: unresolvedCandidatesSchema,
  evaluation_selections: evaluationSelectionsSchema.optional(),
  minutes_selection: minutesSelectionSchema.optional(),
}).strict().superRefine((file, ctx) => {
  for (const [field, selections] of [['selections', file.selections], ['evaluation_selections', file.evaluation_selections ?? []]] as const) {
    for (const [index, selection] of selections.entries()) {
      if (selection.target.jurisdiction !== file.jurisdiction) {
        ctx.addIssue({ code: 'custom', path: [field, index, 'target', 'jurisdiction'], message: 'Target belongs to another jurisdiction' })
      }
    }
  }
})
export type JurisdictionSelections = z.infer<typeof jurisdictionSelectionsSchema>
