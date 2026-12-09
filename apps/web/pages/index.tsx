import { Landing } from '../landing/landing'
import type { Props } from './index.server'

export default function Index(props: Props) {
  return <Landing {...props} />
}
