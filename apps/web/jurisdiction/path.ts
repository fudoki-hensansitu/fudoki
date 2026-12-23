import { jurisdictionCodeOf } from '../resource-name'
import type { Jurisdiction } from '../server/api-types'

export const PREFECTURE_SLUGS: Record<string, string> = {
  '01': 'hokkaido',
  '02': 'aomori',
  '03': 'iwate',
  '04': 'miyagi',
  '05': 'akita',
  '06': 'yamagata',
  '07': 'fukushima',
  '08': 'ibaraki',
  '09': 'tochigi',
  '10': 'gunma',
  '11': 'saitama',
  '12': 'chiba',
  '13': 'tokyo',
  '14': 'kanagawa',
  '15': 'niigata',
  '16': 'toyama',
  '17': 'ishikawa',
  '18': 'fukui',
  '19': 'yamanashi',
  '20': 'nagano',
  '21': 'gifu',
  '22': 'shizuoka',
  '23': 'aichi',
  '24': 'mie',
  '25': 'shiga',
  '26': 'kyoto',
  '27': 'osaka',
  '28': 'hyogo',
  '29': 'nara',
  '30': 'wakayama',
  '31': 'tottori',
  '32': 'shimane',
  '33': 'okayama',
  '34': 'hiroshima',
  '35': 'yamaguchi',
  '36': 'tokushima',
  '37': 'kagawa',
  '38': 'ehime',
  '39': 'kochi',
  '40': 'fukuoka',
  '41': 'saga',
  '42': 'nagasaki',
  '43': 'kumamoto',
  '44': 'oita',
  '45': 'miyazaki',
  '46': 'kagoshima',
  '47': 'okinawa',
}

type Named = Pick<Jurisdiction, 'name' | 'slug' | 'prefecture_slug'>

const isPrefecture = (j: Named) => jurisdictionCodeOf(j.name).slice(2, 5) === '000'

export const jurisdictionPath = (j: Named) => (isPrefecture(j) ? `/${j.prefecture_slug}` : `/${j.prefecture_slug}/${j.slug}`)

export const prefecturePathOf = (j: Named) => (isPrefecture(j) ? null : `/${j.prefecture_slug}`)

export const isPathOf = (path: string, j: Named) => path === jurisdictionPath(j) || (!isPrefecture(j) && path === `/${j.prefecture_slug}/${jurisdictionCodeOf(j.name)}`)

const PREFECTURE_CODES = new Map(Object.entries(PREFECTURE_SLUGS).map(([code, slug]) => [slug, code]))
const SLUG = /^(?=.{1,50}$)[a-z]+(-[a-z]+)*$/

export function lookupOf(path: string): { prefecture_code: string; slug: string } | { prefecture_code: string; code: string } | undefined {
  const [, prefecture = '', name = prefecture, ...rest] = path.split('/')
  const prefecture_code = PREFECTURE_CODES.get(prefecture)
  if (!prefecture_code || rest.length > 0) return undefined
  if (/^\d{6}$/.test(name)) return { prefecture_code, code: name }
  return SLUG.test(name) ? { prefecture_code, slug: name } : undefined
}
