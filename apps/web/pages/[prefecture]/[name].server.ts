import { defineHandler, defineHead } from 'void'
import { hubHead, hubProps, placeOf, toYear, type EmptyProps } from './_loader'
import type { HubProps } from '../../jurisdiction/hub/page'

export const loader = defineHandler<HubProps | EmptyProps>((c) => {
  const place = placeOf(c)
  return place.year === undefined ? hubProps(c, place.path) : toYear(c, place)
})
export const head = defineHead<HubProps | EmptyProps>((_c, props) => hubHead(props))
