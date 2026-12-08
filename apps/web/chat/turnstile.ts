interface Turnstile {
  render(el: HTMLElement, options: Record<string, unknown>): string
  execute(id: string): void
  reset(id: string): void
  remove(id: string): void
}
declare global {
  interface Window {
    turnstile?: Turnstile
  }
}

const WARM_TTL_MS = 240_000

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

async function loaded(timeoutMs = 15_000): Promise<Turnstile> {
  if (!window.turnstile && !document.querySelector(`script[src="${SRC}"]`)) {
    const script = document.createElement('script')
    script.src = SRC
    script.async = true
    document.head.appendChild(script)
  }
  const start = Date.now()
  while (!window.turnstile) {
    if (Date.now() - start > timeoutMs) throw new Error('チャットを始めるための確認を読み込めませんでした。ページを再読み込みしてください。')
    await new Promise((r) => setTimeout(r, 100))
  }
  return window.turnstile
}

export async function mountTurnstile(el: HTMLElement, sitekey: string, onInteractive?: (visible: boolean) => void) {
  const turnstile = await loaded()
  let waiting: { resolve: (t: string) => void; reject: (e: Error) => void } | undefined
  const settle = (outcome: { token: string } | { error: string }) => {
    const w = waiting
    waiting = undefined
    if (!w) return
    if ('token' in outcome) w.resolve(outcome.token)
    else w.reject(new Error(outcome.error))
  }
  const id = turnstile.render(el, {
    sitekey,
    action: 'chat-start',
    execution: 'execute',
    appearance: 'interaction-only',
    language: 'ja',
    'before-interactive-callback': () => onInteractive?.(true),
    'after-interactive-callback': () => onInteractive?.(false),
    callback: (token: string) => {
      onInteractive?.(false)
      settle({ token })
    },
    'error-callback': () => {
      onInteractive?.(false)
      settle({ error: '確認に失敗しました。もう一度送ってください' })
    },
    'timeout-callback': () => settle({ error: '確認の時間が切れました。もう一度送ってください' }),
    'expired-callback': () => {
      onInteractive?.(false)
      settle({ error: '確認の期限が切れました。もう一度送ってください' })
      turnstile.reset(id)
    },
  })
  let running = false
  const run = () =>
    new Promise<string>((resolve, reject) => {
      running = true
      waiting = { resolve, reject }
      onInteractive?.(false)
      turnstile.reset(id)
      turnstile.execute(id)
    }).finally(() => {
      running = false
    })
  let warm: { promise: Promise<string>; at: number } | undefined
  const fresh = () => (warm && Date.now() - warm.at < WARM_TTL_MS ? warm : undefined)
  return {
    warm: () => {
      if (fresh() || running) return
      const promise = run()
      warm = { promise, at: Date.now() }
      promise.catch(() => {
        if (warm?.promise === promise) warm = undefined
      })
    },
    token: () => {
      const ready = fresh()?.promise
      warm = undefined
      return ready ?? run()
    },
    remove: () => turnstile.remove(id),
  }
}
