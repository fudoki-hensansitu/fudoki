const JURISDICTION = '\\d{6}'
const HEX = '[0-9a-f]{64}'
const YEAR = '\\d{4}'
const SEQ = '[1-9]\\d{0,8}'
const MEETING = `${JURISDICTION}:[A-Za-z0-9_.\\-]{1,190}`
const MEMBER = `${JURISDICTION}:[^/\\u0000-\\u001f\\u007f]{1,190}`

const RESOURCES = {
  jurisdiction: [['jurisdictions', JURISDICTION]],
  expenditure: [['jurisdictions', JURISDICTION], ['expenditures', HEX]],
  expenditure_subject: [['jurisdictions', JURISDICTION], ['expenditures', HEX], ['subjects', HEX]],
  expenditure_detail: [['jurisdictions', JURISDICTION], ['expenditures', HEX], ['details', HEX]],
  revenue: [['jurisdictions', JURISDICTION], ['revenues', HEX]],
  revenue_subject: [['jurisdictions', JURISDICTION], ['revenues', HEX], ['subjects', HEX]],
  revenue_detail: [['jurisdictions', JURISDICTION], ['revenues', HEX], ['details', HEX]],
  evaluation: [['jurisdictions', JURISDICTION], ['evaluations', HEX]],
  evaluation_sheet: [['jurisdictions', JURISDICTION], ['evaluations', HEX], ['sheets', HEX]],
  project: [['jurisdictions', JURISDICTION], ['projects', HEX]],
  project_year: [['jurisdictions', JURISDICTION], ['projects', HEX], ['years', YEAR]],
  assembly_meeting: [['jurisdictions', JURISDICTION], ['assembly-meetings', MEETING]],
  assembly_speech: [['jurisdictions', JURISDICTION], ['assembly-meetings', MEETING], ['speeches', SEQ]],
  assembly_member: [['jurisdictions', JURISDICTION], ['assembly-members', MEMBER]],
} as const satisfies Record<string, readonly (readonly [string, string])[]>

export type ResourceKind = keyof typeof RESOURCES

type Ids<T extends readonly unknown[]> = { [I in keyof T]: string }
export type NameIds<K extends ResourceKind> = Ids<(typeof RESOURCES)[K]>

export const PARENT_KINDS = {
  expenditure: 'jurisdiction',
  expenditure_subject: 'expenditure',
  expenditure_detail: 'expenditure',
  revenue: 'jurisdiction',
  revenue_subject: 'revenue',
  revenue_detail: 'revenue',
  evaluation: 'jurisdiction',
  evaluation_sheet: 'evaluation',
  project: 'jurisdiction',
  project_year: 'project',
  assembly_meeting: 'jurisdiction',
  assembly_speech: 'assembly_meeting',
  assembly_member: 'jurisdiction',
} as const satisfies Partial<Record<ResourceKind, ResourceKind>>

export type ChildKind = keyof typeof PARENT_KINDS
export type ParentKind<K extends ChildKind> = (typeof PARENT_KINDS)[K]

export const ANY = '-'

const segments = (kind: ResourceKind, wildcard: boolean) =>
  RESOURCES[kind].map(([collection, id]) => `${collection}/(${wildcard ? `${id}|-` : id})`).join('/')

const compiled = new Map<string, RegExp>()
const regexOf = (key: string, source: string) => compiled.get(key) ?? compiled.set(key, new RegExp(`^${source}$`)).get(key)!

export const namePattern = (kind: ResourceKind): RegExp => regexOf(`name:${kind}`, segments(kind, false))

export const searchParentPattern = (kind: ResourceKind): RegExp => regexOf(`search:${kind}`, segments(kind, true))

export const listParentPattern = (kind: ChildKind, anyJurisdiction: boolean): RegExp =>
  anyJurisdiction && PARENT_KINDS[kind] === 'jurisdiction' ? regexOf(`list-any:${kind}`, segments('jurisdiction', true)) : namePattern(PARENT_KINDS[kind])

const scopedOk = (ids: readonly string[]) => ids.slice(1).every((id) => !/^\d{6}:/.test(id) || id === ANY || ids[0] === ANY || id.startsWith(`${ids[0]}:`))

function match(re: RegExp, name: string): string[] | null {
  const m = re.exec(name)
  if (!m) return null
  const ids = m.slice(1).map((s) => s!)
  return scopedOk(ids) ? ids : null
}

export function parseName<K extends ResourceKind>(kind: K, name: string): NameIds<K> | null {
  return match(namePattern(kind), name) as NameIds<K> | null
}

export function parseSearchParent<K extends ResourceKind>(kind: K, name: string): NameIds<K> | null {
  return match(searchParentPattern(kind), name) as NameIds<K> | null
}

export function parseListParent<K extends ChildKind>(kind: K, anyJurisdiction: boolean, name: string): NameIds<ParentKind<K>> | null {
  return match(listParentPattern(kind, anyJurisdiction), name) as NameIds<ParentKind<K>> | null
}

export function formatName<K extends ResourceKind>(kind: K, ...ids: NameIds<K>): string {
  return RESOURCES[kind].map(([collection], i) => `${collection}/${(ids as readonly string[])[i]}`).join('/')
}

export const parentOf = (name: string): string => name.slice(0, name.lastIndexOf('/', name.lastIndexOf('/') - 1))

export const idOf = (name: string): string => name.slice(name.lastIndexOf('/') + 1)

export const jurisdictionCodeOf = (name: string): string => name.split('/')[1]!

export const restPath = (name: string): string => name.split('/').map(encodeURIComponent).join('/')
