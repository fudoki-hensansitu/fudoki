import { defineHandler, defineHead } from 'void'
import { financeHeadOf, financeProps, townPlace, type EmptyProps } from '../_loader'
import type { FinanceProps } from '../../../jurisdiction/finance/page'

export const loader = defineHandler<FinanceProps | EmptyProps>((c) => financeProps(c, townPlace(c)))
export const head = defineHead<FinanceProps | EmptyProps>((_c, props) => financeHeadOf(props))
