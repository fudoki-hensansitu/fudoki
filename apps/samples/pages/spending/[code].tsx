import * as React from 'react'
import { ReceiptMachine } from '../../spending/receipt/receipt'
import { Emblem } from '../../spending/components/parts'
import { Title } from '../../spending/components/title'
import { Footer, Intro } from '../../spending/components/intro'
import { TownSearch } from '../../spending/components/town-search'
import { BASE, yearView } from '../../spending/lib/fudoki'
import type { Props } from './[code].server'

export default function TownPage({ d, town }: Props) {
  const v = yearView(d)
  const base = `${town.path}/${d.year}`
  const [printed, setPrinted] = React.useState(false)
  const [shown, setShown] = React.useState(town.code)
  if (shown !== town.code) (setShown(town.code), setPrinted(false))
  return (
    <>
      <Intro />
      <div className="min-h-[150svh]">
        <ReceiptMachine
          key={town.code}
          onPrinted={() => setPrinted(true)}
          path={`${BASE}/${town.code}`}
          name={town.name}
          kind={town.kind}
          v={v}
          year={d.year}
          pop={d.pop || null}
          base={base}
          head={
            <div className="flex items-center gap-4">
              <Emblem code={town.code} name={town.name} className="size-14 rounded-2xl border-0 p-2" />
              <div className="min-w-0 flex-1">
                <Title size="h1" as="h1">{town.name}</Title>
              </div>
            </div>
          }
        />
        {!d.pop ? <p className="mt-4 text-sm text-muted-foreground">このまちは人口を収録していないので、1人あたりのレシートを出せません。</p> : null}
        {printed || !d.pop ? (
          <section className="ob-rise mt-16" aria-labelledby="other-towns">
            <Title size="h2" id="other-towns" className="mb-4">他のまちの使い道を見る</Title>
            <TownSearch placeholder="他のまちを探す" />
          </section>
        ) : null}
      </div>
      <Footer />
    </>
  )
}
