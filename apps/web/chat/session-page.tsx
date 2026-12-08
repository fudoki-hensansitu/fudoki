import * as React from 'react'
import { Link } from '../nav/link'
import { Button } from '@/components/ui/button'
import { loadSession, takeHandoff, type StoredSession } from './store'
import { loadConversation, loadedConversation } from './conversation-loader'
import { myTownContext } from '../home/towns'

const Conversation = React.lazy(() => loadConversation().then((C) => ({ default: C })))

const header = <div className="h-6" />

function Expired() {
  return (
    <div className="mx-auto flex h-dvh max-w-xl flex-col items-center justify-center gap-4 px-4 text-center">
      <p>この会話はこのブラウザに残っていないか、期限が切れました。会話は保存していないため、最初から聞き直してください。</p>
      <Button variant="link" size="inline" nativeButton={false} render={<Link href="/" />}>
        風土記のトップへ
      </Button>
    </div>
  )
}

export function SessionPage({ id }: { id: string }) {
  const [loaded, setLoaded] = React.useState<{ id: string; session: StoredSession | null } | undefined>(() => {
    const s = takeHandoff(id)
    return s ? { id, session: s } : undefined
  })
  React.useEffect(() => {
    if (loaded?.id === id) return
    const s = loadSession(id)
    setLoaded({ id, session: s && s.expiresAt * 1000 > Date.now() ? s : null })
  }, [id])
  const stored = loaded?.id === id ? loaded.session : undefined
  const [Ready] = React.useState(() => loadedConversation() ?? Conversation)
  return (
    <div id="chat-session">
      <noscript>会話には JavaScript を有効にしてください。</noscript>
      {stored === undefined ? null : stored ? (
        <React.Suspense fallback={<p className="p-6 text-sm text-muted-foreground">会話を開いています…</p>}>
          <Ready key={id} id={id} stored={stored} header={header} context={myTownContext} />
        </React.Suspense>
      ) : (
        <Expired />
      )}
    </div>
  )
}
