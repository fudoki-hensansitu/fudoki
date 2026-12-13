import { HubScreen, type HubProps } from '../../jurisdiction/hub/page'
import { EmptyTown } from '../../jurisdiction/app/town'
import type { EmptyProps } from './_loader'

export default function Town(props: HubProps | EmptyProps) {
  return 'kind' in props ? <EmptyTown {...props} /> : <HubScreen {...props} />
}
