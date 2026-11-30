// 自治体の集約。自治体コード・名前・都道府県を決める。
import { z } from 'zod'
import { JurisdictionCode } from '../shared/domain'

export const Jurisdiction = z.strictObject({
  jurisdiction_code: JurisdictionCode,
  name: z.string().describe('自治体の名前（例: 武蔵野市）'),
  prefecture_code: z.string().regex(/^\d{2}$/),
  prefecture_name: z.string(),
  ocd_id: z.string(),
  official_url: z.url().nullable().describe('公式サイト'),
})
export type Jurisdiction = z.infer<typeof Jurisdiction>


/**
 * 収録の無い自治体・年度・資料区分で、利用者を案内する統計の出典。数字は風土記に取り込まない（ADR 0037）。
 * 自治体が決算書を公開していない年度も、総務省の地方財政状況調査が普通会計の決算を款・項まで公開している。
 */
export const UNCOVERED_SOURCES = [
  {
    title: '市町村決算カード（総務省）',
    url: 'https://www.soumu.go.jp/iken/zaisei/card.html',
    description: '市町村ごとの普通会計の決算を、目的別（款）・性質別で1枚にまとめたもの。都道府県別の Excel。',
  },
  {
    title: '地方財政状況調査 市町村分 調査表（e-Stat）',
    url: 'https://www.e-stat.go.jp/stat-search/files?toukei=00200251&tstat=000001077755',
    description:
      '全市町村の普通会計の決算。表07〜13「歳出内訳及び財源内訳」が目的別の款・項（一部の款は項まで）を持つ。データセットの「調査年」は決算年度の翌年。',
  },
]

export const MAX_JURISDICTION_PAGE_SIZE = 100
export const DEFAULT_JURISDICTION_PAGE_SIZE = 20

