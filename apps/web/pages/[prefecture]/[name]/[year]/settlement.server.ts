import { defineHandler, defineHead } from 'void'
import { moneyProps, placeOf, yearHeadOf } from '../../_loader'
import type { MoneyProps } from '../../../../jurisdiction/money/page'

export const loader = defineHandler<MoneyProps>((c) => moneyProps(c, placeOf(c), 'settlement'))
export const head = defineHead<MoneyProps>((_c, props) => yearHeadOf(props, 'settled'))
