import { SessionPage } from '../../chat/session-page'
import type { SessionProps } from './_session'

export default function Session(props: SessionProps) {
  return <SessionPage id={props.id} />
}
