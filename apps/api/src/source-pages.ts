import { z } from 'zod'
import { EVALUATION_ORIGIN_TABLE } from './evaluation/repository'
import type { Db } from './shared/repository/db'

const PAGE_TEXT_TABLE = 'source_page_text'

const SHA256 = /^[0-9a-f]{64}$/

export const sourcePageInput = z.strictObject({
  origin: z.string().min(1).max(256).describe('出典の sha256（64桁の16進）か origin_id'),
  page: z.number().int().min(1).max(100_000).describe('PDF の物理頁（1始まり）'),
})
export type SourcePageInput = z.infer<typeof sourcePageInput>

export type SourcePageResult =
  | { status: 'ok'; origin_sha256: string; title: string; url: string; page: number; page_count: number; text: string; truncated: boolean }
  | { status: 'invalid'; message: string }
  | { status: 'not_found'; message: string }
  | { status: 'unavailable'; message: string }

interface Origin { sha256: string; title: string; url: string }

const ORIGINS =
  `SELECT "origin_id", "sha256", "title", "url", "landing_url" FROM ${EVALUATION_ORIGIN_TABLE}`

type OriginRecord = { sha256: string | null; title: string | null; url: string; landing_url: string | null }

const officialUrl = (r: OriginRecord) => (r.landing_url && new URL(r.url).hostname === 'web.archive.org' ? r.landing_url : r.url)

async function resolveOrigin(db: Db, origin: string): Promise<Origin | null> {
  const column = SHA256.test(origin) ? 'sha256' : 'origin_id'
  const row = await db.prepare(`SELECT "sha256", "title", "url", "landing_url" FROM (${ORIGINS}) WHERE "${column}" = ? ORDER BY "origin_id" LIMIT 1`).bind(origin).first<OriginRecord>()
  return row?.sha256 && SHA256.test(row.sha256) ? { sha256: row.sha256, title: row.title ?? '', url: officialUrl(row) } : null
}

export async function readSourcePage(db: Db, raw: unknown): Promise<SourcePageResult> {
  const parsed = sourcePageInput.safeParse(raw)
  if (!parsed.success) return { status: 'invalid', message: 'origin（sha256 か origin_id）と page（1以上の整数）を指定してください' }
  const { origin, page } = parsed.data
  const found = await resolveOrigin(db, origin)
  if (!found) return { status: 'not_found', message: '風土記の出典に無い origin です' }
  const count = await db.prepare(`SELECT MAX("page") AS "page_count" FROM ${PAGE_TEXT_TABLE} WHERE "sha256" = ?`).bind(found.sha256).first<{ page_count: number | null }>()
  const pageCount = count?.page_count ?? 0
  if (!pageCount) return { status: 'unavailable', message: 'この出典の文字はありません（文字の層の無い PDF を含む）。url の公式の資料を案内してください' }
  if (page > pageCount) return { status: 'invalid', message: `この出典は ${pageCount} 頁です` }
  const row = await db.prepare(`SELECT "text", "truncated" FROM ${PAGE_TEXT_TABLE} WHERE "sha256" = ? AND "page" = ?`).bind(found.sha256, page).first<{ text: string; truncated: number }>()
  return {
    status: 'ok', origin_sha256: found.sha256, title: found.title, url: found.url, page, page_count: pageCount,
    text: row?.text ?? '', truncated: Boolean(row?.truncated),
  }
}
