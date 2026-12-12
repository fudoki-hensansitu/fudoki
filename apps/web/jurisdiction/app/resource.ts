import * as React from 'react'

type Thenable<T> = Promise<T> & { status?: 'pending' | 'fulfilled' | 'rejected'; value?: T; reason?: unknown }

export const FAILED = Symbol('failed')
export type Loaded<T> = T | typeof FAILED

function settled<T>(value: T): Thenable<T> {
  const p = Promise.resolve(value) as Thenable<T>
  p.status = 'fulfilled'
  p.value = value
  return p
}

const RETRY_AFTER_MS = 3000

export class Resources {
  private map = new Map<string, Thenable<unknown>>()
  private failedAt = new Map<string, number>()

  constructor(seed: Record<string, unknown> = {}) {
    for (const [k, v] of Object.entries(seed)) this.map.set(k, settled(v))
  }

  set<T>(key: string, value: T) {
    this.failedAt.delete(key)
    this.map.set(key, settled(value))
  }

  peek<T>(key: string): T | undefined {
    const p = this.map.get(key) as Thenable<T> | undefined
    return p?.status === 'fulfilled' ? p.value : undefined
  }

  get<T>(key: string, load: () => Promise<T>): Promise<Loaded<T>> {
    const hit = this.map.get(key) as Thenable<Loaded<T>> | undefined
    const failedAt = this.failedAt.get(key)
    if (hit && !(failedAt !== undefined && Date.now() - failedAt > RETRY_AFTER_MS)) return hit
    this.failedAt.delete(key)
    const p = load().then(
      (v) => Object.assign(p, { status: 'fulfilled', value: v }).value as Loaded<T>,
      () => {
        this.failedAt.set(key, Date.now())
        return Object.assign(p, { status: 'fulfilled', value: FAILED }).value as Loaded<T>
      },
    ) as Thenable<Loaded<T>>
    this.map.set(key, p)
    return p
  }
}

const KEPT = new Map<string, Resources>()
export function resourcesOf(code: string) {
  if (typeof window === 'undefined') return new Resources()
  const kept = KEPT.get(code)
  if (kept) return kept
  const res = new Resources()
  KEPT.clear()
  KEPT.set(code, res)
  return res
}

const noop = () => () => {}
export const useHydrated = () => React.useSyncExternalStore(noop, () => true, () => false)

export function ClientSuspense({ fallback, ready, children }: { fallback: React.ReactNode; ready?: boolean; children: React.ReactNode }) {
  const hydrated = useHydrated()
  const [unwrapped] = React.useState(!!ready)
  if (unwrapped) return children
  return hydrated ? React.createElement(React.Suspense, { fallback }, children) : fallback
}
