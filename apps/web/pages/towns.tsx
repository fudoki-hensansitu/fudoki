import { Home } from '../home/home'
import type { Props } from './towns.server'

export default function Towns(props: Props) {
  return <Home {...props} />
}
