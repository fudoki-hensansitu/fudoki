import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { isTransientR2Error, matchesDeclaredFormat, originKey, saveOriginal, selectedOriginals, type Original, type Transport } from './archive'
import type { SelectedEvaluation, SelectedSource } from './schema'

const pdfBody = (text: string) => new TextEncoder().encode(`%PDF-1.7\n${text}`)
const hash = (body: Uint8Array) => createHash('sha256').update(body).digest('hex')
const pdf = (body: Uint8Array, name: string) => ({ download_url: `https://example.com/${name}.pdf`, sha256: hash(body), format: 'pdf' as const, pdf_type: 'text' as const })
const base = { status: 'selected' as const, title: '資料', landing_url: 'https://example.com/', inspected_at: '2026-10-07T00:00:00Z' }

function transport(bodies: Record<string, Uint8Array>) {
  const puts: { key: string; body: Uint8Array; contentType: string }[] = []
  const api: Transport = {
    async download({ download_url }) { return bodies[download_url]! },
    async put(key, body, contentType) { puts.push({ key, body, contentType }) },
  }
  return { api, puts }
}

test('the same original declared for several documents and years is one object named by its content', () => {
  const body = pdfBody('budget')
  const scope = [{ account: '一般会計', direction: 'expenditure' as const, pages: [{ start: 1, end: 1 }] }]
  const source = (document_kind: 'initial' | 'settlement', name: string): SelectedSource => ({ ...base,
    target: { jurisdiction: '132047', fiscal_year: 2024, document_kind }, files: [{ ...pdf(body, name), scope }] })
  const evaluation: SelectedEvaluation = { ...base, target: { jurisdiction: '132047', fiscal_year: 2023, document_kind: 'settlement' }, files: [{ ...pdf(body, 'c'), pages: null }] }
  const originals = selectedOriginals([{ selections: [source('initial', 'a'), source('settlement', 'b')], evaluation_selections: [evaluation] }])
  expect([...originals.keys()]).toEqual([`origins/${hash(body)}.pdf`])
})

test('an original is put only when its bytes match the ledger and are the declared format', async () => {
  const body = pdfBody('budget')
  const original = pdf(body, 'a')
  const saved = transport({ [original.download_url]: body })
  await saveOriginal(original, saved.api)
  expect(saved.puts).toEqual([{ key: originKey(original), body, contentType: 'application/pdf' }])

  const changed = transport({ [original.download_url]: pdfBody('replaced') })
  await expect(saveOriginal(original, changed.api)).rejects.toThrow('Original changed')
  expect(changed.puts).toHaveLength(0)

  const html = new TextEncoder().encode('<!doctype html><title>404</title>')
  const page: Original = { ...original, sha256: hash(html) }
  const error = transport({ [page.download_url]: html })
  await expect(saveOriginal(page, error.api)).rejects.toThrow('not a PDF')
  expect(error.puts).toHaveLength(0)
})

test('a CSV that is really an HTML or JSON error page is rejected', () => {
  const encode = (text: string) => new TextEncoder().encode(text)
  expect(matchesDeclaredFormat(encode('﻿款,項\n1,2\n'), 'csv')).toBe(true)
  for (const text of ['<!doctype html>', '  <html>', '{"error":1}', '[]']) expect(matchesDeclaredFormat(encode(text), 'csv')).toBe(false)
})

test('R2 rate limit and server errors are transient and client errors are not', () => {
  expect(isTransientR2Error('Status code: 429')).toBe(true)
  expect(isTransientR2Error('Status code: 503 Service Unavailable')).toBe(true)
  expect(isTransientR2Error('Status code: 403')).toBe(false)
})
