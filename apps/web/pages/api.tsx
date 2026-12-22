import { Landing } from '../home/landing'
import type { Props } from './api.server'

export default function Api(props: Props) {
  return <Landing {...props} />
}
