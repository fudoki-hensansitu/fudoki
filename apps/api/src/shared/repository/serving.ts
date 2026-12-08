import type { Db } from './db'

export async function isServing(db: Db): Promise<boolean> {
  try {
    const row = await db.prepare(`SELECT value FROM control WHERE key = 'serving'`).first<{ value: string }>()
    return row?.value === 'on'
  } catch {
    return false
  }
}
