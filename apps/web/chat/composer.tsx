import * as React from 'react'
import { ArrowRightIcon, StopIcon } from '@phosphor-icons/react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

/** server/limits.ts の MAX_USER_TEXT と同じ。超えたら送れないことを先に見せる */
export const MAX_TEXT = 2000

/** 入口と会話の画面で共有する、丸い入力欄。Enter で送り、Shift+Enter で改行する（変換中の Enter は確定に使う）。
 * 高さは field-sizing: content で文に合わせて伸ばし、上限を超えたら枠の中で縦に流す */
export function Composer({
  onSubmit,
  onStop,
  busy = false,
  pending = false,
  disabled = false,
  placeholder,
  autoFocus,
  onFocus,
  compact = false,
  transitionName,
}: {
  /** false を返すか reject したら、送れなかったとして入力を戻す */
  onSubmit: (text: string) => void | boolean | Promise<void | boolean>
  onStop?: () => void
  /** 応答の生成中（止められる） */
  busy?: boolean
  /** 送信の準備中（会話を始める確認など） */
  pending?: boolean
  disabled?: boolean
  placeholder: string
  autoFocus?: boolean
  /** 入力欄に触れたとき */
  onFocus?: () => void
  /** 会話の画面の続きの入力向けの小さい大きさ（入口の hero は大きい） */
  compact?: boolean
  /** view-transition-name。入口と会話の画面の入力欄に同じ名前を付け、移るときに入力欄を滑らせる */
  transitionName?: string
}) {
  const [text, setText] = React.useState('')
  const over = text.length > MAX_TEXT
  const canSend = !disabled && !busy && !pending && !over && text.trim().length > 0
  const submit = () => {
    if (!canSend) return
    const value = text.trim()
    setText('')
    // 送れなかったら質問を戻す。待つ間に新しく書き始めていたら、その下書きを残す
    const restore = () => setText((current) => (current === '' ? value : current))
    void Promise.resolve()
      .then(() => onSubmit(value))
      .then(
        (ok) => ok === false && restore(),
        restore,
      )
  }
  const onSubmitForm = (e: React.FormEvent) => {
    e.preventDefault()
    submit()
  }
  return (
      <form onSubmit={onSubmitForm} style={transitionName ? { viewTransitionName: transitionName } : undefined}>
        {/* group の has-disabled は送るボタンの disabled にも効くので、空の間も枠と送るボタンを薄くしない */}
        <InputGroup
          data-disabled={disabled || undefined}
          className={cn(
            'min-h-14 rounded-[28px] bg-background shadow-[var(--shadow-pill)] has-disabled:bg-background has-disabled:opacity-100 data-disabled:opacity-50 dark:bg-card dark:has-disabled:bg-card',
            compact ? undefined : 'sm:min-h-18 sm:rounded-[36px]',
          )}
        >
          <InputGroupTextarea
            rows={1}
            aria-label="風土記の AI への質問"
            value={text}
            placeholder={placeholder}
            autoFocus={autoFocus}
            disabled={disabled}
            aria-invalid={over || undefined}
            // oxlint-disable-next-line design/color-opacity, design/text-size -- 既存のずれ（透明度）。PC で大きく打てる入力欄は見出しではないので段の外の 20px を許す
            className={cn('max-h-48 min-h-0 py-4 pl-5 text-base leading-6 placeholder:text-muted-foreground/80 md:text-base', compact ? 'sm:pl-6' : 'sm:py-6 sm:pl-7 sm:text-xl sm:leading-7 md:text-xl')}
            onFocus={onFocus}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              // 変換中の Enter は確定に使う。Safari は確定の直後の Enter を keyCode 229 で送る
              if (e.key !== 'Enter' || e.shiftKey) return
              e.preventDefault()
              if (!e.nativeEvent.isComposing && e.keyCode !== 229) submit()
            }}
          />
          <InputGroupAddon align="inline-end" className={cn('self-end pr-2 pb-2 sm:pr-3', !compact && 'sm:pb-3')}>
            {over ? <InputGroupText className="tabular-nums">{`${text.length} / ${MAX_TEXT}`}</InputGroupText> : null}
            {busy && onStop ? (
              <InputGroupButton type="button" variant="secondary" size="icon-sm" onClick={onStop} aria-label="止める" className="size-10 rounded-full">
                <StopIcon />
              </InputGroupButton>
            ) : (
              <InputGroupButton
                type="submit"
                variant="default"
                size="icon-sm"
                disabled={!canSend}
                aria-label="送る"
                className={cn("size-10 rounded-full disabled:opacity-100 [&_svg:not([class*='size-'])]:size-5", !compact && "sm:size-13 sm:[&_svg:not([class*='size-'])]:size-6")}
              >
                {pending ? <Spinner /> : <ArrowRightIcon />}
              </InputGroupButton>
            )}
          </InputGroupAddon>
        </InputGroup>
      </form>
    )
}
