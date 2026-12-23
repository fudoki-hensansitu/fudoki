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

const documentFields = {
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

const csvFileFields = { download_url: z.httpUrl(), format: z.literal('csv') }
const pdfFileFields = { download_url: z.httpUrl(), format: z.literal('pdf'), pdf_type: pdfTypeSchema }

export const candidateFileSchema = z.discriminatedUnion('format', [
  z.object({ ...csvFileFields, sha256: sha256Schema.nullable(), scope: csvScopeSchema.nullable() }).strict(),
  z.object({ ...pdfFileFields, sha256: sha256Schema.nullable(), scope: pdfContentsSchema.nullable() }).strict(),
])

export const selectedFileSchema = z.discriminatedUnion('format', [
  z.object({ ...csvFileFields, sha256: sha256Schema, scope: csvScopeSchema }).strict(),
  z.object({ ...pdfFileFields, sha256: sha256Schema, scope: pdfContentsSchema }).strict(),
])
export type SelectedFile = z.infer<typeof selectedFileSchema>

function rejectDuplicateFiles(document: { files: { download_url: string; sha256: string | null }[] }, ctx: z.RefinementCtx) {
  const urls = new Set<string>()
  const hashes = new Set<string>()
  for (const [index, file] of document.files.entries()) {
    if (urls.has(file.download_url) || (file.sha256 !== null && hashes.has(file.sha256))) {
      ctx.addIssue({ code: 'custom', path: ['files', index], message: 'Duplicate file' })
    }
    urls.add(file.download_url)
    if (file.sha256 !== null) hashes.add(file.sha256)
  }
}

export const sourceCandidateSchema = z.object({
  id: nonEmptyString,
  ...documentFields,
  files: z.array(candidateFileSchema).min(1),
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
  files: z.array(z.object({
    key: nonEmptyString,
    sha256: sha256Schema,
    final_url: z.httpUrl(),
  }).strict()).min(1),
  archived_at: z.iso.datetime({ offset: true }),
}).strict()
export type ArchivedOrigin = z.infer<typeof archivedOriginSchema>

const selectedFields = {
  status: z.literal('selected'),
  ...documentFields,
  archive: archivedOriginSchema.nullable(),
}
const unselectedFields = {
  status: z.literal('unselected'),
  reason: nonEmptyString,
}

export const sourceSelectionSchema = z.discriminatedUnion('status', [
  z.object({ target: sourceTargetSchema, ...selectedFields, files: z.array(selectedFileSchema).min(1) }).strict().superRefine(rejectDuplicateFiles),
  z.object({ target: sourceTargetSchema, ...unselectedFields, candidates: z.array(sourceCandidateSchema) }).strict(),
])
export type SourceSelection = z.infer<typeof sourceSelectionSchema>
export type SelectedSource = Extract<SourceSelection, { status: 'selected' }>

function checkArchive(
  ctx: z.RefinementCtx,
  path: (string | number)[],
  files: { format: 'csv' | 'pdf'; sha256: string }[],
  receipt: ArchivedOrigin,
  slot: string,
  singleKey: (format: 'csv' | 'pdf') => string,
) {
  if (receipt.files.length !== files.length) {
    ctx.addIssue({ code: 'custom', path, message: 'Archive differs from the selected files' })
    return
  }
  const keys = new Set<string>()
  for (const [fileIndex, file] of files.entries()) {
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

type RefinedSelection<T extends SourceTarget> =
  | { status: 'selected'; target: T; files: { format: 'csv' | 'pdf'; sha256: string }[]; archive: ArchivedOrigin | null }
  | { status: 'unselected'; target: T; candidates: { id: string }[] }

function refineSelections<T extends SourceTarget>(slot: (target: T) => string, key: (target: T, format: 'csv' | 'pdf') => string) {
  return (selections: RefinedSelection<T>[], ctx: z.RefinementCtx) => {
    const targets = new Set<string>()
    for (const [index, selection] of selections.entries()) {
      const targetId = targetKey(selection.target)
      if (targets.has(targetId)) ctx.addIssue({ code: 'custom', path: [index, 'target'], message: 'Duplicate target' })
      targets.add(targetId)
      if (selection.status === 'unselected') {
        const ids = selection.candidates.map(candidate => candidate.id)
        if (new Set(ids).size !== ids.length) ctx.addIssue({ code: 'custom', path: [index, 'candidates'], message: 'Duplicate candidate ID' })
      } else if (selection.archive) {
        checkArchive(ctx, [index, 'archive'], selection.files, selection.archive, slot(selection.target), format => key(selection.target, format))
      }
    }
  }
}

export const sourceSelectionsSchema = z.array(sourceSelectionSchema).superRefine(refineSelections(originObjectSlot, originObjectKey))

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

const evaluationPdfFields = { ...pdfFileFields, pages: pdfScopeSchema.nullable() }
const evaluationCsvFields = { ...csvFileFields, acquisition: powerBiAcquisitionSchema }

export const evaluationCandidateSchema = z.object({
  id: nonEmptyString,
  ...documentFields,
  files: z.array(z.discriminatedUnion('format', [
    z.object({ ...evaluationPdfFields, sha256: sha256Schema.nullable() }).strict(),
    z.object({ ...evaluationCsvFields, sha256: sha256Schema.nullable() }).strict(),
  ])).min(1),
}).strict().superRefine(rejectDuplicateFiles)

export const selectedEvaluationFileSchema = z.discriminatedUnion('format', [
  z.object({ ...evaluationPdfFields, sha256: sha256Schema }).strict(),
  z.object({ ...evaluationCsvFields, sha256: sha256Schema }).strict(),
])

export const evaluationSelectionSchema = z.discriminatedUnion('status', [
  z.object({ target: settlementTargetSchema, ...selectedFields, files: z.array(selectedEvaluationFileSchema).min(1) }).strict().superRefine(rejectDuplicateFiles),
  z.object({ target: settlementTargetSchema, ...unselectedFields, candidates: z.array(evaluationCandidateSchema) }).strict(),
])
export type EvaluationSelection = z.infer<typeof evaluationSelectionSchema>
export type SelectedEvaluation = Extract<EvaluationSelection, { status: 'selected' }>

export const evaluationSelectionsSchema = z.array(evaluationSelectionSchema).superRefine(refineSelections(evaluationObjectSlot, evaluationObjectKey))

export function targetKey(target: SourceTarget): string {
  return JSON.stringify([
    target.jurisdiction, target.fiscal_year, target.document_kind,
    target.document_kind === 'supplementary' ? target.amendment_number : null,
  ])
}

export const minutesSelectionSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('selected'), url: z.httpUrl(), since: z.number().int().min(2019), inspected_at: z.iso.datetime({ offset: true }) }).strict(),
  z.object({ status: z.literal('excluded'), url: z.httpUrl().nullable(), inspected_at: z.iso.datetime({ offset: true }), reason: nonEmptyString }).strict(),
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
