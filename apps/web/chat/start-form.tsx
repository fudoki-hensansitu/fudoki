import * as React from 'react'
import { useRouter } from '@void/react'
import { Composer } from './composer'
import { MAX_CONTEXT } from './history'
import { handOff, saveSession, type StoredSession } from './store'
import { loadConversation } from './conversation-loader'
import { mountTurnstile } from './turnstile'

type Turnstile = Awaited<ReturnType<typeof mountTurnstile>>
const MOUNT_WAIT_MS = 10_000
const HANDOFF_WAIT_MS = 1500

function useSessionMaker(sitekey: string, onError: (message: string) => void) {
  const widget = React.useRef<HTMLDivElement>(null)
  const turnstile = React.useRef<Turnstile>(undefined)
  const [mounted] = React.useState(() => {
    let resolve!: (t: Turnstile) => void
    const promise = new Promise<Turnstile>((r) => (resolve = r))
    return { promise, resolve }
  })
  const [challenge, setChallenge] = React.useState(false)
  const onErrorRef = React.useRef(onError)
  onErrorRef.current = onError
  React.useEffect(() => {
    if (!sitekey || !widget.current) return
    let removed = false
    mountTurnstile(widget.current, sitekey, setChallenge)
      .then((t) => {
        if (removed) return t.remove()
        turnstile.current = t
        mounted.resolve(t)
      })
      .catch((e: Error) => onErrorRef.current(e.message))
    return () => {
      removed = true
      turnstile.current?.remove()
    }
  }, [sitekey])
  const create = React.useCallback(async () => {
    const t = turnstile.current ?? (await Promise.race([mounted.promise, new Promise<undefined>((r) => setTimeout(r, MOUNT_WAIT_MS))]))
    if (!t) throw new Error('確認の準備ができていません。少し待ってから送ってください')
    const turnstileToken = await t.token()
    const res = await fetch('/api/sessions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ turnstileToken }) })
    const body = (await res.json()) as { id?: string; token?: string; expiresAt?: number; error?: { message: string } }
    if (!res.ok || !body.id || !body.token) throw new Error(body.error?.message ?? '会話を始められませんでした')
    return { id: body.id, token: body.token, expiresAt: body.expiresAt ?? 0 }
  }, [mounted])
  const warm = () => turnstile.current?.warm()
  return { widget, challenge, create, warm }
}

export function SessionVerifier({ sitekey, connectRef }: { sitekey: string; connectRef: React.RefObject<(() => Promise<{ id: string; session: StoredSession }>) | undefined> }) {
  const [error, setError] = React.useState<string>()
  const { widget, challenge, create } = useSessionMaker(sitekey, setError)
  React.useEffect(() => {
    connectRef.current = async () => {
      const made = await create()
      return { id: made.id, session: { token: made.token, expiresAt: made.expiresAt, entry: location.pathname } }
    }
    return () => void (connectRef.current = undefined)
  }, [connectRef, create])
  return (
    <>
      <div ref={widget} className={challenge ? 'mb-3 flex justify-center' : 'hidden'} />
      {error ? <p role="alert" className="mb-3 text-sm text-destructive">{error}</p> : null}
    </>
  )
}

export function StartForm({
  sitekey,
  placeholder,
  prefix = '',
  suggestions = [],
  unavailable = '風土記の AI に聞く機能は準備中です。',
  context,
  onStart,
  before,
  after,
  transitionName,
}: {
  sitekey: string
  placeholder: string
  prefix?: string
  suggestions?: string[]
  unavailable?: string
  context?: () => string | undefined
  onStart?: (id: string, session: StoredSession) => void
  before?: React.ReactNode
  after?: (start: (text: string) => Promise<boolean>, pending: boolean) => React.ReactNode
  transitionName?: string
}) {
  const router = useRouter()
  const [pending, setPending] = React.useState(false)
  const [error, setError] = React.useState<string>()
  const { widget, challenge, create, warm } = useSessionMaker(sitekey, setError)

  const start = async (text: string) => {
    setPending(true)
    setError(undefined)
    const loading = loadConversation().catch(() => undefined)
    try {
      const body = await create()
      const pendingContext = context?.()?.slice(0, MAX_CONTEXT)
      const session: StoredSession = { token: body.token, expiresAt: body.expiresAt, pending: prefix ? `${prefix}${text}` : text, entry: location.pathname, ...(pendingContext ? { pendingContext } : {}) }
      if (!saveSession(body.id, session))
        throw new Error('このブラウザでは会話を保存できないため始められません（プライベートブラウズや保存の制限を確かめてください）')
      if (onStart) {
        setPending(false)
        onStart(body.id, session)
        return true
      }
      handOff(body.id, session)
      await Promise.race([loading, new Promise((r) => setTimeout(r, HANDOFF_WAIT_MS))])
      await router.visit(`/s/${body.id}`, { viewTransition: true })
      return true
    } catch (e) {
      setPending(false)
      setError(e instanceof Error ? e.message : String(e))
      return false
    }
  }

  if (!sitekey)
    return <p className="text-sm text-muted-foreground">{unavailable}</p>
  return (
    <div className="ask-dock flex flex-col">
      {suggestions.length > 0 ? (
        <div className="mb-2 flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
          {suggestions.map((q) => (
            <button key={q} type="button" disabled={pending} onClick={() => void start(q)} className="shrink-0 rounded-full border bg-background px-4 py-2 text-sm transition-colors hover:border-primary hover:bg-accent hover:text-accent-foreground disabled:opacity-50">
              {q}
            </button>
          ))}
        </div>
      ) : null}
      {before}
      <Composer onSubmit={start} pending={pending} placeholder={placeholder} onFocus={warm} transitionName={transitionName} />
      <div ref={widget} className={challenge ? 'mt-3 flex justify-center' : 'hidden'} />
      {error ? <p role="alert" className="mt-3 text-sm text-destructive">{error}</p> : null}
      {after?.(start, pending)}
    </div>
  )
}
