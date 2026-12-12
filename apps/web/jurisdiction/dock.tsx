import * as React from 'react'
import { AskDock } from './ask-dock'

type DockProps = React.ComponentProps<typeof AskDock>
const Slot = React.createContext<{ current: DockProps | null }>({ current: null })

export function useDock(props: DockProps | null) {
  React.useContext(Slot).current = props
}

export function DockLayout({ children }: { children: React.ReactNode }) {
  const [slot] = React.useState<{ current: DockProps | null }>(() => ({ current: null }))
  return (
    <Slot.Provider value={slot}>
      {children}
      <DockHost slot={slot} />
    </Slot.Provider>
  )
}

function DockHost({ slot }: { slot: { current: DockProps | null } }) {
  const props = slot.current
  if (!props) return null
  const detail = props.detail && (() => slot.current?.detail?.() ?? '')
  const preset = props.preset && ((q: string) => slot.current?.preset?.(q))
  return <AskDock key={props.code} {...props} detail={detail} preset={preset} />
}
