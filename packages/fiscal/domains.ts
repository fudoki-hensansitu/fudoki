import { COFOG_DIVISION_LABELS } from './cofog-master'

export interface DomainFrame {
  id: string
  name: string
  cofog: string
  examples: string
}

const FRAMES: [id: string, cofog: string, examples: string][] = [
  ['bosai', '03', '消防・防犯・交通安全'],
  ['fukushi', '10', '保育園・学童・介護・障害のある人の支援・生活保護'],
  ['kyoiku', '09', '小中学校・給食・幼稚園'],
  ['iryo', '07', '健診・予防接種・保健所'],
  ['kurashi', '06', '住まい・再開発・まちの整備'],
  ['sangyo', '04', '商店街・中小企業・仕事さがし・道路・バス'],
  ['kankyo', '05', 'ごみ・リサイクル・省エネ'],
  ['bunka', '08', '図書館・体育館・公園'],
  ['gyosei', '01', '窓口・税・議会・借金の返済'],
  ['boei', '02', ''],
]

export const DOMAIN_FRAMES: DomainFrame[] = FRAMES.map(([id, cofog, examples]) => ({ id, name: COFOG_DIVISION_LABELS[cofog]!, cofog, examples }))

export const OTHER_FRAME: DomainFrame = { id: 'other', name: 'その他', cofog: '', examples: '分野を一つに決められない支出' }

const covers = (prefix: string, code: string) => code === prefix || code.startsWith(`${prefix}.`)

export function frameOf(cofog: string): DomainFrame | undefined {
  return DOMAIN_FRAMES.find((f) => covers(f.cofog, cofog))
}
