import * as React from 'react'
import { loadHomeCode, loadRecent, saveHomeCode, type RecentJurisdiction } from './recent'
import type { MapEntry } from '../jurisdiction/index-table'

const KEY = 'fudoki:home-town'
const EVENT = 'fudoki:home-town'

export type Town = RecentJurisdiction

export type TownPage = { entries: MapEntry[]; next: string | null }

const searchTowns = (q: string, cursor: string | null, signal?: AbortSignal): Promise<TownPage | null> =>
  fetch(`/api/jurisdictions?${new URLSearchParams({ name: q, ...(cursor ? { cursor } : {}) })}`, { signal })
    .then((r) => (r.ok ? (r.json() as Promise<TownPage>) : null))
    .then((p) => (p && Array.isArray(p.entries) ? p : null))
    .catch(() => null)

const TYPING_MS = 150

export function useTownSearch(open: boolean, q: string) {
  const [page, setPage] = React.useState<(TownPage & { q: string }) | null | undefined>(undefined)
  const [attempt, retry] = React.useReducer((n: number) => n + 1, 0)
  const loading = React.useRef<AbortController | null>(null)
  const [tries, bump] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    loading.current?.abort()
    loading.current = null
    if (!open) return
    const controller = new AbortController()
    const timer = setTimeout(() => void searchTowns(q, null, controller.signal).then((p) => !controller.signal.aborted && setPage(p && { ...p, q })), q ? TYPING_MS : 0)
    return () => {
      clearTimeout(timer)
      controller.abort()
      loading.current?.abort()
      loading.current = null
    }
  }, [open, q, attempt])
  const next = page?.next ?? null
  const more = () => {
    if (loading.current || !page || next === null) return
    const word = page.q
    const controller = new AbortController()
    loading.current = controller
    void searchTowns(word, next, controller.signal).then((p) => {
      if (controller.signal.aborted) return
      if (p) setPage((cur) => (cur && cur.q === word && cur.next === next ? { q: word, entries: [...cur.entries, ...p.entries], next: p.next } : cur))
      setTimeout(() => {
        if (loading.current === controller) loading.current = null
        bump()
      }, p ? 0 : 3000)
    })
  }
  const entries = page === undefined || (page && page.entries.length === 0 && next !== null) ? undefined : (page?.entries ?? null)
  return { entries, entriesQuery: page?.q, hasMore: next !== null, more, moreKey: `${page?.entries.length ?? 0}:${tries}`, retry }
}

export const townOf = (code: string): Promise<MapEntry | undefined | null> =>
  fetch(`/api/jurisdictions?${new URLSearchParams({ code })}`)
    .then((r) => (r.ok ? (r.json() as Promise<MapEntry[]>).then((x) => x[0]) : null))
    .catch(() => null)

function read(): Town | null {
  try {
    const home = loadHomeCode()
    if (!home) return null
    const t = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Town | null
    return t?.code === home ? t : loadRecent().find((r) => r.code === home) || null
  } catch {
    return null
  }
}

export function setMyTown(t: Town | null) {
  try {
    if (t) localStorage.setItem(KEY, JSON.stringify(t))
    else localStorage.removeItem(KEY)
  } catch {}
  saveHomeCode(t?.code ?? null)
  window.dispatchEvent(new Event(EVENT))
}

export function myTownContext() {
  const t = read()
  return t ? `利用者が住んでいるまち（本人が選んだもの）: ${t.name}（自治体コード: ${t.code}）` : ''
}

export function useMyTown() {
  const [town, setTown] = React.useState<Town | null>(null)
  const [recent, setRecent] = React.useState<Town[]>([])
  const [ready, setReady] = React.useState(false)
  React.useEffect(() => {
    let alive = true
    const sync = () => {
      const t = read()
      const home = loadHomeCode()
      if (!t && home) {
        const look = (wait: number) =>
          void townOf(home).then((e) => {
            if (!alive || loadHomeCode() !== home) return
            if (e === null) return void setTimeout(() => look(Math.min(wait * 2, 30_000)), wait)
            if (e) setMyTown({ code: e.code, name: e.name, path: e.path })
            else setReady(true)
          })
        look(2_000)
      } else setReady(true)
      setTown(t)
      setRecent(loadRecent())
    }
    sync()
    window.addEventListener(EVENT, sync)
    window.addEventListener('storage', sync)
    return () => {
      alive = false
      window.removeEventListener(EVENT, sync)
      window.removeEventListener('storage', sync)
    }
  }, [])
  return { ready, town, recent: recent.filter((r) => r.code !== town?.code), set: setMyTown }
}
