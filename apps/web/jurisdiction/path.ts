import prefectures from '../../../packages/jurisdictions/prefectures.json'
import registry from '../../../packages/jurisdictions/jurisdictions.json'

const PREFECTURES: Record<string, string> = prefectures.slugs
const SLUGS = new Map(Object.entries(registry.jurisdictions as Record<string, { slug?: string }>).map(([code, j]) => [code, j.slug]))

export const TOPIC_SEGMENTS = new Set(['spending', 'revenue', 'elections', 'budget', 'settlement'])

export const PREFECTURE_SLUGS = new Set(Object.values(PREFECTURES))

export const jurisdictionPath = (code: string) => {
  const prefecture = `/${PREFECTURES[code.slice(0, 2)]}`
  return code.slice(2, 5) === '000' ? prefecture : `${prefecture}/${SLUGS.get(code) ?? code}`
}

let codesByPath: Map<string, string> | undefined
export const codeOfPath = (path: string): string | undefined => {
  codesByPath ??= new Map([...SLUGS.keys()].map((code) => [jurisdictionPath(code), code]))
  const hit = codesByPath.get(path)
  if (hit) return hit
  const [, prefectureSlug, name, ...rest] = path.split('/')
  const prefecture = Object.entries(PREFECTURES).find(([, slug]) => slug === prefectureSlug)?.[0]
  return prefecture && name && rest.length === 0 && /^\d{6}$/.test(name) && name.startsWith(prefecture) && name.slice(2, 5) !== '000' ? name : undefined
}
