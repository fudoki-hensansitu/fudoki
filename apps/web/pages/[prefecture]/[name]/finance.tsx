import { FinanceScreen, type FinanceProps } from '../../../jurisdiction/finance/page'
import { EmptyTown } from '../../../jurisdiction/app/town'
import type { EmptyProps } from '../_loader'

export default function Finance(props: FinanceProps | EmptyProps) {
  return 'kind' in props ? <EmptyTown {...props} /> : <FinanceScreen {...props} />
}
