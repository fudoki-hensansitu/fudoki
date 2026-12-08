import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const WORKER_CONFIG = fileURLToPath(new URL('../.cloudflare/output/v1/workers/default/worker.config.json', import.meta.url))
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url))

if (!existsSync(WORKER_CONFIG)) throw new Error(`build の出力が無い: ${WORKER_CONFIG}`)
const config = JSON.parse(readFileSync(WORKER_CONFIG, 'utf8')) as { assets?: { runWorkerFirst?: string[] } }
const rules = config.assets?.runWorkerFirst
if (!rules || rules.length !== 1 || rules[0] !== '/**') throw new Error(`run_worker_first が想定と違う: ${JSON.stringify(rules)}`)
config.assets!.runWorkerFirst = [
  '/**',
  '!/assets/*',
  '!/jurisdictions/*/emblem.svg',
  ...readdirSync(PUBLIC, { withFileTypes: true })
    .filter((e) => e.name !== 'jurisdictions')
    .map((e) => (e.isDirectory() ? `!/${e.name}/*` : `!/${e.name}`)),
]
writeFileSync(WORKER_CONFIG, JSON.stringify(config))
