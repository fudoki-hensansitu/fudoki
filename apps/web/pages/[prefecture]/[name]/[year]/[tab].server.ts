import { defineHandler, defineHead } from 'void'
import { jurisdictionHead, routeProps, type JurisdictionProps } from '../../_loader'

export const loader = defineHandler<JurisdictionProps>((c) => routeProps(c, ['prefecture', 'name', 'year', 'tab'].map((k) => c.req.param(k) ?? '')))
export const head = defineHead<JurisdictionProps>((_c, props) => jurisdictionHead(props))
