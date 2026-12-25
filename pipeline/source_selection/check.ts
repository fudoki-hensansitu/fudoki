import { readFile, readdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { jurisdictionSelectionsSchema, minutesRowsSchema } from './schema'

export async function checkSelections(directory = import.meta.dir) {
  const files = (await readdir(directory)).filter(name => /^\d{6}\.json$/.test(name)).sort()
  if (!files.length) throw new Error('No jurisdiction selection files')
  const reports = []
  const minutesDirectory = join(directory, 'minutes')
  const minutesFiles = existsSync(minutesDirectory) ? (await readdir(minutesDirectory)).sort() : []
  const selectedMinutes = new Set<string>()
  for (const file of files) {
    const ledger = jurisdictionSelectionsSchema.parse(JSON.parse(await readFile(join(directory, file), 'utf8')))
    if (ledger.jurisdiction !== file.slice(0, 6)) throw new Error(`Jurisdiction mismatch: ${file}`)
    const records = ledger.selections
    let minutesRows = 0
    if (ledger.minutes_selection?.status === 'selected') {
      selectedMinutes.add(ledger.jurisdiction)
      const minutesFile = join(minutesDirectory, `${ledger.jurisdiction}.jsonl`)
      if (!existsSync(minutesFile)) throw new Error(`Selected minutes without rows: minutes/${ledger.jurisdiction}.jsonl`)
      const lines = (await readFile(minutesFile, 'utf8')).split('\n').filter(line => line.length > 0)
      minutesRows = minutesRowsSchema.parse(lines.map(line => JSON.parse(line))).length
    }
    reports.push({
      jurisdiction: file.slice(0, 6),
      targets: records.length,
      candidates: records.reduce((total, record) => total + (record.status === 'unselected' ? record.candidates.length : 0), 0),
      selected: records.filter(record => record.status === 'selected').length,
      selected_files: records.reduce((total, record) => total + (record.status === 'selected' ? record.files.length : 0), 0),
      unresolved_candidates: ledger.unresolved_candidates.length,
      evaluation_selected: (ledger.evaluation_selections ?? []).filter(record => record.status === 'selected').length,
      minutes: ledger.minutes_selection?.status ?? null,
      minutes_rows: minutesRows,
    })
  }
  for (const file of minutesFiles) {
    const match = /^(\d{6})\.jsonl$/.exec(file)
    if (!match || !selectedMinutes.has(match[1]!)) throw new Error(`Minutes rows without a selected minutes_selection: minutes/${file}`)
  }
  return reports
}

if (import.meta.main) {
  if (Bun.argv.slice(2).length) {
    console.error('Usage: bun pipeline/source_selection/check.ts')
    process.exitCode = 2
  } else checkSelections().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(JSON.stringify({ error: String(error) }))
    process.exitCode = 1
  })
}
