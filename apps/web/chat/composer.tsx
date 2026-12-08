import * as React from 'react'
import { ArrowRightIcon, StopIcon } from '@phosphor-icons/react'
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupText, InputGroupTextarea } from '@/components/ui/input-group'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'

export const MAX_TEXT = 2000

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
  onSubmit: (text: string) => void | boolean | Promise<void | boolean>
  onStop?: () => void
  busy?: boolean
  pending?: boolean
  disabled?: boolean
  placeholder: string
  autoFocus?: boolean
  onFocus?: () => void
  compact?: boolean
  transitionName?: string
}) {
  const [text, setText] = React.useState('')
  const over = text.length > MAX_TEXT
  const canSend = !disabled && !busy && !pending && !over && text.trim().length > 0
  const submit = () => {
    if (!canSend) return
    const value = text.trim()
    setText('')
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
            // oxlint-disable-next-line design/color-opacity, design/text-size
            className={cn('max-h-48 min-h-0 py-4 pl-5 text-base leading-6 placeholder:text-muted-foreground/80 md:text-base', compact ? 'sm:pl-6' : 'sm:py-6 sm:pl-7 sm:text-xl sm:leading-7 md:text-xl')}
            onFocus={onFocus}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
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
