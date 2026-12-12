import { defineHandler, defineHead } from 'void'
import { moneyProps, placeOf, toLatest, yearHeadOf } from '../_loader'
import type { MoneyProps } from '../../../jurisdiction/money/page'

export const loader = defineHandler<MoneyProps>((c) => {
  const place = placeOf(c)
  return place.year === undefined ? toLatest(c, place.path, 'settled') : moneyProps(c, place, 'settlement')
})
export const head = defineHead<MoneyProps>((_c, props) => yearHeadOf(props, 'settled'))
