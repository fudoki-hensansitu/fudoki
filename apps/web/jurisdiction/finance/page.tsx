import { useDock } from '../dock'
import type { PageData } from '../types'
import { FinanceSections } from '../app/finance'
import { Elsewhere, TownFrame, useTown } from '../app/town'

export type FinanceProps = { data: PageData; year: number; sitekey: string }

export function FinanceScreen({ data, year, sitekey }: FinanceProps) {
  useDock({ name: data.name, code: data.code, sitekey, year, section: '財政', askLabel: '財政について質問' })
  useTown(data)
  return (
    <TownFrame data={data} title="財政">
      <div className="pt-6">
        <div className="flex flex-col gap-8">
          <FinanceSections finance={data.finance} year={year} population={data.population} prefecture={data.code.slice(2, 5) === '000'} />
          <Elsewhere data={data} />
        </div>
      </div>
    </TownFrame>
  )
}
