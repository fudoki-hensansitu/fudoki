import type { Db } from './db'

const FRESH_MS = 60_000
const STALE_MS = 300_000
const WAIT_MS = 2_000

let started = 0
let stopped = 0
let on: { at: number } | undefined

export function forgetServing() {
  started = 0
  stopped = 0
  on = undefined
}

async function readServing(db: Db, at: number): Promise<boolean | undefined> {
  const order = ++started
  try {
    const row = await db.prepare(`SELECT value FROM control WHERE key = 'serving'`).first<{ value: string }>()
    const serving = row?.value === 'on'
    if (!serving) {
      stopped = Math.max(stopped, order)
      on = undefined
    } else if (order > stopped && at > (on?.at ?? -Infinity)) on = { at }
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

export async function unavailableReason(db: Db, now = Date.now(), wait = WAIT_MS): Promise<string | undefined> {
  const age = on ? now - on.at : Infinity
  if (age < FRESH_MS) return undefined
  const read = readServing(db, now)
  const serving = age < STALE_MS ? await within(read, wait) : await read
  if (serving === false) return '提供を停止しています'
  if (serving || age < STALE_MS) return undefined
  return '一時的に応答できません。時間をおいて試してください'
}
