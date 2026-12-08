import { defineHandler, defineHead } from 'void'
import { jurisdictionHead, routeProps, type JurisdictionProps } from './_loader'
import { SESSION_HEAD, sessionProps, type SessionProps } from './_session'

export type Props = JurisdictionProps | SessionProps

export const loader = defineHandler<Props>((c) => {
  const prefecture = c.req.param('prefecture') ?? ''
  const name = c.req.param('name') ?? ''
  if (prefecture === 's') return sessionProps(c, name)
  return routeProps(c, [prefecture, name])
})
export const head = defineHead<Props>((_c, props) => (props.kind === 'session' ? SESSION_HEAD : jurisdictionHead(props)))
