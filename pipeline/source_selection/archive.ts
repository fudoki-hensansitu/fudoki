import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadOriginal } from './download'
import { fetchPowerBiCsv } from './powerbi'
import { jurisdictionSelectionsSchema, type JurisdictionSelections, type PowerBiAcquisition } from './schema'

const BUCKET = 'fudoki-inputs'
const PREFIX = 'origins/'

export type Original = { download_url: string; sha256: string; format: 'csv' | 'pdf'; acquisition?: PowerBiAcquisition }
export type Transport = {
  download(original: Original): Promise<Uint8Array>
  put(key: string, body: Uint8Array, contentType: string): Promise<void>
}

export const originKey = (original: Pick<Original, 'sha256' | 'format'>) => `${PREFIX}${original.sha256}.${original.format}`

export function matchesDeclaredFormat(body: Uint8Array, format: 'csv' | 'pdf'): boolean {
  const start = body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf ? 3 : 0
  const decoded = new TextDecoder('latin1').decode(body.subarray(start, start + 1024))
  if (format === 'pdf') return decoded.includes('%PDF-')
  const head = decoded.trimStart().toLowerCase()
  return !(head.startsWith('<') || head.startsWith('{') || head.startsWith('['))
}

export function selectedOriginals(ledgers: Pick<JurisdictionSelections, 'selections' | 'evaluation_selections'>[]): Map<string, Original> {
  const originals = new Map<string, Original>()
  for (const ledger of ledgers) {
    for (const selection of [...ledger.selections, ...(ledger.evaluation_selections ?? [])]) {
      if (selection.status !== 'selected') continue
      for (const file of selection.files) if (!originals.has(originKey(file))) originals.set(originKey(file), file)
    }
  }
  return originals
}

export async function saveOriginal(original: Original, transport: Transport): Promise<void> {
  const body = await transport.download(original)
  if (createHash('sha256').update(body).digest('hex') !== original.sha256) throw new Error('Original changed; inspect and reselect before archiving')
  if (!matchesDeclaredFormat(body, original.format)) throw new Error(`Original is not a ${original.format.toUpperCase()}; inspect and reselect before archiving`)
  await transport.put(originKey(original), body, original.format === 'pdf' ? 'application/pdf' : 'text/csv')
}

export function isTransientR2Error(stderr: string): boolean {
  return /Status code: (?:429|5\d\d)\b/.test(stderr)
}

async function runCf(...args: string[]): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const process = Bun.spawn(['cf', 'r2', 'objects', ...args, '--bucket-name', BUCKET, '--quiet'], { stdout: 'pipe', stderr: 'pipe' })
    const [stdout, stderr, status] = await Promise.all([new Response(process.stdout).text(), new Response(process.stderr).text(), process.exited])
    if (status === 0) return stdout
    if (attempt >= 5 || !isTransientR2Error(stderr)) throw new Error(`cf R2 ${args[0]} failed (exit ${status}): ${stderr.slice(0, 200)}`)
    await Bun.sleep(5_000 * 2 ** attempt)
  }
}

async function storedKeys(): Promise<Set<string>> {
  const keys = new Set<string>()
  for (let after: string | undefined; ;) {
    const page: { key: string }[] = JSON.parse(await runCf('list', '--prefix', PREFIX, '--per-page', '1000', ...(after ? ['--start-after', after] : [])))
    for (const { key } of page) keys.add(key)
    const last = page.at(-1)?.key
    if (last === undefined) return keys
    if (after !== undefined && last <= after) throw new Error('Non-advancing R2 pagination')
    after = last
  }
}

const cfTransport: Transport = {
  async download({ download_url, acquisition }) {
    return (await (acquisition ? fetchPowerBiCsv(download_url, acquisition) : downloadOriginal(download_url))).body
  },
  async put(key, body, contentType) {
    const directory = await mkdtemp(join(tmpdir(), 'fudoki-origin-'))
    try {
      const path = join(directory, 'origin')
      await writeFile(path, body)
      await runCf('put', key, '--file', path, '--content-type', contentType)
    } finally { await rm(directory, { recursive: true, force: true }) }
  },
}

const USAGE = `Usage: bun pipeline/source_selection/archive.ts [--write] [--jurisdiction CODE]
選定した出典のうち R2 に無いものを挙げる。--write なら取って、sha256 が台帳と合えば置く。1つでも置けなければ、残りを置いてから exit 1。`

async function main(args: string[]) {
  if (args.includes('--help')) { console.log(USAGE); return }
  let write = false
  let jurisdiction: string | undefined
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--write') write = true
    else if (args[index] === '--jurisdiction' && /^\d{6}$/.test(args[index + 1] ?? '')) jurisdiction = args[++index]
    else throw new Error(`Unknown or incomplete argument: ${args[index]}`)
  }
  const names = (await readdir(import.meta.dir)).filter(name => /^\d{6}\.json$/.test(name) && (!jurisdiction || name === `${jurisdiction}.json`))
  if (!names.length) throw new Error('No matching jurisdiction file')
  const ledgers = await Promise.all(names.map(async name => jurisdictionSelectionsSchema.parse(JSON.parse(await readFile(join(import.meta.dir, name), 'utf8')))))
  const originals = selectedOriginals(ledgers)
  const stored = await storedKeys()
  const missing = [...originals].filter(([key]) => !stored.has(key))
  const failed: { key: string; download_url: string; reason: string }[] = []
  if (write) {
    for (const [key, original] of missing) {
      await saveOriginal(original, cfTransport).catch(error => failed.push({ key, download_url: original.download_url, reason: String(error) }))
    }
  }
  console.log(JSON.stringify({ selected: originals.size, missing: missing.map(([key, { download_url }]) => ({ key, download_url })), failed }, null, 2))
  if (failed.length) process.exitCode = 1
}

if (import.meta.main) main(Bun.argv.slice(2)).catch(error => { console.error(JSON.stringify({ error: String(error) })); process.exitCode = 1 })
