import type * as React from 'react'
import { CaretLeftIcon } from '@phosphor-icons/react'
import { Title } from '@/components/ui/title'
import { Link } from '../nav/link'

export function BackTitle({ href, town, title }: { href: string; town: string; title: React.ReactNode }) {
  return (
    <Link href={href} aria-label={`${town}へ戻る`} className="group -ml-2 flex h-9 min-w-0 items-center gap-1 rounded-full px-2 no-underline">
      <CaretLeftIcon className="size-5 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
      <Title size="headline" as="h1" className="min-w-0 truncate">{title}</Title>
    </Link>
  )
}
