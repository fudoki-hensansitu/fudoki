import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { PRIVATE_TABLES } from './shared/repository/columns'

const PRIVATE_READERS: Record<string, string[]> = {
  control: ['shared/repository/serving.ts'],
  sync_state: [],
  api_usage_daily: ['free-tier.ts'],
}

test('出さない表を読むのは決めたモジュールだけで、表の全部をなめるコードも無い', () => {
  expect(Object.keys(PRIVATE_READERS).sort()).toEqual(Object.keys(PRIVATE_TABLES).sort())
  const src = new URL('./', import.meta.url)
  const files = (readdirSync(src, { recursive: true }) as string[])
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== 'testing.ts' && !f.startsWith('gen/'))
  for (const [table, allowed] of Object.entries(PRIVATE_READERS)) {
    const readers = files.filter((f) => new RegExp(`\\b${table}\\b`).test(readFileSync(new URL(f, src), 'utf8')))
    expect(readers.sort(), table).toEqual(allowed)
  }
  const scans = files.filter((f) => /Object\.(keys|entries|values)\(\s*SYNCED_TABLES\s*\)|\bin SYNCED_TABLES\b/.test(readFileSync(new URL(f, src), 'utf8')))
  expect(scans).toEqual([])
})
