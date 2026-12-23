import { invalid, MAX_PAGE_OFFSET } from '../domain'

const b64 = (s: string) => btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const unb64 = (s: string) => atob(s.replaceAll('-', '+').replaceAll('_', '/'))

async function fingerprint(parts: unknown[]): Promise<string> {
  const data = new TextEncoder().encode(JSON.stringify(parts))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  return [...digest.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

export type PageKey = (string | number | null)[]

export async function nextKeyToken(offset: number, key: PageKey, parts: unknown[]): Promise<string> {
  return b64(JSON.stringify({ o: offset, h: await fingerprint(parts), k: key }))
}

export async function nextToken(offset: number, parts: unknown[]): Promise<string> {
  return b64(JSON.stringify({ o: offset, h: await fingerprint(parts) }))
}

const parseToken = async (token: string, parts: unknown[]): Promise<{ o: number; k?: unknown }> => {
  let parsed: { o?: unknown; h?: unknown; k?: unknown } | null
  try {
    parsed = JSON.parse(unb64(token))
  } catch {
    throw invalid('page_token が不正です')
  }
  if (typeof parsed !== 'object' || parsed === null || typeof parsed.o !== 'number' || !Number.isSafeInteger(parsed.o) || parsed.o < 0)
    throw invalid('page_token が不正です')
  if (parsed.o > MAX_PAGE_OFFSET)
    throw invalid(`page_token の位置が上限（${MAX_PAGE_OFFSET}）を超えています。条件を絞ってください`)
  if (parsed.h !== (await fingerprint(parts)))
    throw invalid('page_token は別の問い合わせのものです。page_size 以外の入力を変えずに渡してください')
  return { o: parsed.o, k: parsed.k }
}

export async function decodeToken(token: string | undefined, parts: unknown[]): Promise<number> {
  return token ? (await parseToken(token, parts)).o : 0
}

export async function decodeKeyToken(token: string | undefined, parts: unknown[], width: number): Promise<{ offset: number; key?: PageKey }> {
  if (!token) return { offset: 0 }
  const { o, k } = await parseToken(token, parts)
  if (!Array.isArray(k) || k.length !== width || !k.every((v) => v === null || typeof v === 'string' || Number.isSafeInteger(v))) throw invalid('page_token が不正です')
  return { offset: o, key: k }
}
