import * as React from 'react'

export default function Reset() {
  React.useEffect(() => {
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith('fudoki:')) localStorage.removeItem(k)
    } catch {}
    window.location.replace('/towns')
  }, [])
  return <main className="px-4 pt-10 text-sm text-muted-foreground">リセットしています…</main>
}
