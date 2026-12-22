import { Home } from '../fiscal/home'
import type { Props } from './fiscal.server'

export default function Fiscal(props: Props) {
  return <Home {...props} />
}
