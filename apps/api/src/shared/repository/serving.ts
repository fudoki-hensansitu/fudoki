import type { Db } from './db'

/** kill switch: control の serving が 'on' 以外なら止める。読めないときも止める（公開の口と内部の RPC で同じ） */
export async function serving(db: Db): Promise<boolean> {
  try {
    const row = await db.prepare(`SELECT value FROM control WHERE key = 'serving'`).first<{ value: string }>()
    return row?.value === 'on'
  } catch {
    return false
  }
}
