import * as React from 'react'
import { CircleHalfIcon, DesktopIcon, MoonIcon, SunIcon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { applyTheme, currentTheme, DEFAULT_THEME, THEME_EVENT, type Theme } from './theme'

const THEME_OPTIONS: { value: Theme; label: string; icon: React.ReactNode }[] = [
  { value: 'system', label: '端末に合わせる', icon: <DesktopIcon /> },
  { value: 'light', label: 'ライト', icon: <SunIcon /> },
  { value: 'dark', label: 'ダーク', icon: <MoonIcon /> },
]

export function ThemeChoices() {
  const [theme, setTheme] = React.useState<Theme>(DEFAULT_THEME)
  React.useEffect(() => {
    const sync = () => setTheme(currentTheme())
    sync()
    window.addEventListener(THEME_EVENT, sync)
    return () => window.removeEventListener(THEME_EVENT, sync)
  }, [])
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>テーマ</DropdownMenuLabel>
      </DropdownMenuGroup>
      <DropdownMenuRadioGroup value={theme} onValueChange={(v) => applyTheme(v as Theme)}>
        {THEME_OPTIONS.map((o) => (
          <DropdownMenuRadioItem key={o.value} value={o.value} className="gap-2 [&_svg]:size-4 [&_svg]:text-muted-foreground">
            {o.icon}
            {o.label}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  )
}

export function ThemeMenu() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-lg" aria-label="テーマ" title="テーマ" className="text-muted-foreground" />}>
        <CircleHalfIcon className="size-5" aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <ThemeChoices />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
