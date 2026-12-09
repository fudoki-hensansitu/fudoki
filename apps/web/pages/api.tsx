import { Landing } from '../landing/landing'
import type { Props } from './api.server'

export default function Api(props: Props) {
  return <Landing {...props} />
}
