import { defineHandler, defineHead } from 'void'
import { hubHead, hubProps, townPlace, type EmptyProps } from './_loader'
import type { HubProps } from '../../jurisdiction/hub/page'

export const loader = defineHandler<HubProps | EmptyProps>((c) => hubProps(c, townPlace(c)))
export const head = defineHead<HubProps | EmptyProps>((_c, props) => hubHead(props))
