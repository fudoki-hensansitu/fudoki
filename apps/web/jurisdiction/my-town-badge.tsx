import { CaretDownIcon, HouseLineIcon, XIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useMyTown } from '../home/towns'

export function MyTownBadge({ code }: { code: string }) {
  const { town, set } = useMyTown()
  if (town?.code !== code) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="sm" className="rounded-full border-border px-3" />}>
        <HouseLineIcon className="size-3.5" aria-hidden="true" />
        私のまち
        <CaretDownIcon className="size-3 opacity-70" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-48">
        <DropdownMenuItem onClick={() => set(null)} className="gap-2 [&_svg]:text-muted-foreground">
          <XIcon />
          私のまちを解除
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
