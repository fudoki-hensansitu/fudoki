import { expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkSelections } from './check'
import type { JurisdictionSelections, SourceCandidate } from './schema'

test('selection checks work with municipality files alone and reject a mismatched filename', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fudoki-selection-check-'))
  const candidate: SourceCandidate = {
    id: 'csv', title: '一般会計歳出', landing_url: 'https://example.com/budget',
    inspected_at: '2026-10-07T00:00:00Z',
    files: [{ download_url: 'https://example.com/budget.csv', sha256: 'a'.repeat(64), format: 'csv', scope: [{ account: '一般会計', direction: 'expenditure' }] }],
  }
  const ledger: JurisdictionSelections = {
    jurisdiction: '132241', name: '多摩市', official_url: 'https://www.city.tama.lg.jp/',
    selections: [{
      target: { jurisdiction: '132241', fiscal_year: 2023, document_kind: 'initial' },
      candidates: [candidate], selected_candidate_id: candidate.id, archive: null, reason: '単独で必要な情報を持つ。',
    }],
    unresolved_candidates: [{ candidate: { ...candidate, id: 'unknown' }, missing: ['fiscal_year'], reason: '会計が未確定。' }],
  }
  try {
    await writeFile(join(directory, '132241.json'), JSON.stringify(ledger))
    expect(await checkSelections(directory)).toEqual([{
      jurisdiction: '132241', targets: 1, candidates: 1, selected: 1,
      storage_slots: 1, selected_files: 1, unresolved_candidates: 1, evaluation_selected: 0, minutes: null, minutes_rows: 0,
    }])
    await rm(join(directory, '132241.json'))
    await writeFile(join(directory, '132047.json'), JSON.stringify(ledger))
    await expect(checkSelections(directory)).rejects.toThrow('Jurisdiction mismatch')
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('upload receipts preserve saved keys and reject duplicate, foreign-slot and wrong-format keys', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fudoki-selection-keys-'))
  const files = ['a', 'b'].map(value => ({
    download_url: `https://example.com/${value}.csv`, sha256: value.repeat(64), format: 'csv' as const,
    scope: [{ account: '一般会計', direction: 'expenditure' as const }],
  }))
  const ledger = {
    jurisdiction: '132241', name: '多摩市', official_url: 'https://www.city.tama.lg.jp/', unresolved_candidates: [],
    selections: [{
      target: { jurisdiction: '132241', fiscal_year: 2023, document_kind: 'initial' },
      candidates: [{ id: 'csv', title: '予算', landing_url: 'https://example.com/budget', inspected_at: '2026-10-07T00:00:00Z', files }],
      selected_candidate_id: 'csv', reason: '必要な分冊。',
      archive: { bucket: 'fudoki-inputs', candidate_id: 'csv', archived_at: '2026-10-07T00:01:00Z', files: files.map((file, index) => ({
        key: `fiscal/source-selection/132241/2023/initial-${index + 1}.csv`, sha256: file.sha256, final_url: file.download_url,
      })) },
    }],
  }
  const path = join(directory, '132241.json')
  try {
    await writeFile(path, JSON.stringify(ledger))
    expect((await checkSelections(directory))[0]!.selected).toBe(1)
    for (const indices of [[2, 1], [1, 7]]) {
      const retained = structuredClone(ledger)
      retained.selections[0]!.archive.files.forEach((file, index) => { file.key = `fiscal/source-selection/132241/2023/initial-${indices[index]}.csv` })
      await writeFile(path, JSON.stringify(retained))
      expect((await checkSelections(directory))[0]!.selected).toBe(1)
    }
    for (const key of ['fiscal/source-selection/132241/2023/initial-1.csv', 'fiscal/source-selection/132047/2023/initial-2.csv', 'fiscal/source-selection/132241/2023/initial-2.pdf']) {
      const invalid = structuredClone(ledger)
      invalid.selections[0]!.archive.files[1]!.key = key
      await writeFile(path, JSON.stringify(invalid))
      await expect(checkSelections(directory)).rejects.toThrow('Archive differs')
    }
  } finally { await rm(directory, { recursive: true, force: true }) }
})

test('selected minutes need sorted rows without session codes, and rows need a selected minutes_selection', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'fudoki-selection-minutes-'))
  const ledger: JurisdictionSelections = {
    jurisdiction: '131105', name: '目黒区', official_url: 'https://www.city.meguro.tokyo.jp/', selections: [], unresolved_candidates: [],
    minutes_selection: { status: 'selected', url: 'https://www.kensakusystem.jp/meguro/', since: 2024, inspected_at: '2026-11-25T16:20:36Z', reason: '取れる。' },
  }
  const row = (local_id: string, url = `https://www.kensakusystem.jp/meguro/cgi-bin3/ResultFrame.exe?fileName=${local_id}&startPos=0`) =>
    JSON.stringify({ local_id, url, sha: 'a'.repeat(16) })
  const rows = join(directory, 'minutes', '131105.jsonl')
  try {
    await writeFile(join(directory, '131105.json'), JSON.stringify(ledger))
    await expect(checkSelections(directory)).rejects.toThrow('Selected minutes without rows')
    await mkdir(join(directory, 'minutes'))
    await writeFile(rows, `${row('R060101A')}\n${row('R060102B')}\n`)
    expect((await checkSelections(directory))[0]).toMatchObject({ minutes: 'selected', minutes_rows: 2 })
    for (const lines of [[row('R060102B'), row('R060101A')], [row('R060101A'), row('R060101A')], [row('R060101A', 'https://www.kensakusystem.jp/meguro/cgi-bin3/ResultFrame.exe?Code=x&fileName=R060101A')]]) {
      await writeFile(rows, `${lines.join('\n')}\n`)
      await expect(checkSelections(directory)).rejects.toThrow()
    }
    await writeFile(rows, `${row('R060101A')}\n`)
    await writeFile(join(directory, '131105.json'), JSON.stringify({ ...ledger, minutes_selection: { status: 'excluded', url: null, inspected_at: '2026-11-25T16:20:36Z', reason: '取らない。' } }))
    await expect(checkSelections(directory)).rejects.toThrow('Minutes rows without a selected minutes_selection')
  } finally { await rm(directory, { recursive: true, force: true }) }
})
