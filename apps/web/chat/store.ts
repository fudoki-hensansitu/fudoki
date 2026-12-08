import type { UIMessage } from 'ai'

export interface StoredSession {
  token: string
  expiresAt: number
  pending?: string
  pendingContext?: string
  entry?: string
  messages?: UIMessage[]
}

const key = (id: string) => `fudoki:chat:${id}`

let handoff: { id: string; session: StoredSession } | undefined
export function handOff(id: string, session: StoredSession) {
  handoff = { id, session }
}
export function takeHandoff(id: string): StoredSession | undefined {
  if (handoff?.id !== id) return undefined
  const { session } = handoff
  handoff = undefined
  return session
}

export function loadSession(id: string): StoredSession | undefined {
  try {
    const raw = sessionStorage.getItem(key(id))
    return raw ? (JSON.parse(raw) as StoredSession) : undefined
  } catch {
    return undefined
  }
}

export function saveSession(id: string, session: StoredSession): boolean {
  try {
    sessionStorage.setItem(key(id), JSON.stringify(session))
    return true
  } catch {
    return false
  }
}
