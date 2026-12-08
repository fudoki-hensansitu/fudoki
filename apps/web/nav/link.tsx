import * as React from 'react'
import { Link as VoidLink } from '@void/react'

export function Link(props: React.ComponentProps<typeof VoidLink>) {
  return <VoidLink prefetch {...props} />
}
