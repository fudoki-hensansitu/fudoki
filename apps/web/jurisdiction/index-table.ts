import type { JurisdictionKind } from './types'

export type MapEntry = {
  code: string
  name: string
  prefecture: string
  kind: JurisdictionKind
  path: string
}
