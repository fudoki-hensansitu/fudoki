import type { Db } from './db'

const FRESH_MS = 60_000
const STALE_MS = 300_000
const WAITS = { known: 2_000, unknown: 10_000 }

let started = 0
let applied = 0
let on: { at: number } | undefined

export function forgetServing() {
  started = 0
  applied = 0
  on = undefined
}

async function readServing(db: Db, at: number): Promise<boolean | undefined> {
  const order = ++started
  try {
    const row = await db.prepare(`SELECT value FROM control WHERE key = 'serving'`).first<{ value: string }>()
    const serving = row?.value === 'on'
    if (order > applied) {
      applied = order
      on = serving ? { at } : undefined
    }
    return serving
  } catch {
    return undefined
  }
}

async function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  try {
    return await Promise.race([promise, late])
  } finally {
    clearTimeout(timer)
  }
}

export async function unavailableReason(db: Db, now = Date.now(), waits = WAITS): Promise<string | undefined> {
  const age = on ? now - on.at : Infinity
  if (age < FRESH_MS) return undefined
  const known = age < STALE_MS
  const serving = await within(readServing(db, now), known ? waits.known : waits.unknown)
  if (serving === false) return '提供を停止しています'
  if (serving || known) return undefined
  return '一時的に応答できません。時間をおいて試してください'
}
