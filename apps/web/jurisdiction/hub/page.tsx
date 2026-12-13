import * as React from 'react'
import { useNavigation } from '@void/react'
import { ChatsCircleIcon, GlobeIcon, ListBulletsIcon, MapPinIcon, PiggyBankIcon, ReceiptIcon, UsersIcon, WalletIcon, type Icon } from '@phosphor-icons/react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardTitle } from '@/components/ui/card'
import { Separator } from '@/components/ui/separator'
import { Spinner } from '@/components/ui/spinner'
import { Title, titleVariants } from '@/components/ui/title'
import { cn } from '@/lib/utils'
import { Link } from '../../nav/link'
import type { AskHandle, PresetAnswer } from '../ask-dock'
import { AssistantPanel } from '../assistant-panel'
import { useDock } from '../dock'
import { MyTownBadge } from '../my-town-badge'
import type { Question, QuestionFeed } from '../questions/types'
import { appPageYears, FINANCE_SLUG, formatPeople, hasDocument, TAB_SLUGS, type PageData } from '../types'
import { useTown } from '../app/town'

export type HubProps = { data: PageData; questions?: QuestionFeed; sitekey: string }

type Door = { key: string; label: string; sub: string; icon: Icon; href: string }

export function HubScreen({ data, questions, sitekey }: HubProps) {
  useTown(data)
  const ask = React.useRef<AskHandle>(null)
  const years = React.useMemo(() => appPageYears(data), [data])
  const latestOf = (doc: 'initial' | 'settlement') => years.find((y) => hasDocument(data, y, doc))
  const year = latestOf('initial') ?? latestOf('settlement') ?? years[0]
  const preset = React.useMemo(() => {
    if (!questions) return undefined
    const byId = new Map(questions.questions.map((q) => [q.id, q]))
    const byText = new Map(questions.questions.map((q) => [q.q, q]))
    const follow = (q: Question) => q.follow.map((f) => byId.get(f)?.q ?? f)
    return (text: string): PresetAnswer | undefined => {
      const q = byText.get(text)
      return q ? { answer: q.answer, follow: follow(q), source: q.source } : undefined
    }
  }, [questions])
  useDock({ name: data.name, code: data.code, sitekey, year, preset, handle: ask, startOpen: false, launcher: false })
  const idle = useNavigation().state === 'idle'
  const [opening, setOpening] = React.useState<string | null>(null)
  React.useEffect(() => void (idle && setOpening(null)), [idle])
  const yearPath = (y: number | undefined, slug: string) => `${data.path}/${y ?? year}/${slug}`
  const doors: Door[] = [
    { key: 'money', label: '予算', sub: '何に使う予定か', icon: WalletIcon, href: yearPath(latestOf('initial'), TAB_SLUGS.money) },
    { key: 'settled', label: '決算', sub: '何に使ったか', icon: ReceiptIcon, href: yearPath(latestOf('settlement'), TAB_SLUGS.settled) },
    { key: 'projects', label: '事業', sub: '一つ一つの使い道', icon: ListBulletsIcon, href: yearPath(year, TAB_SLUGS.projects) },
    { key: 'overview', label: '財政', sub: '借金と貯金', icon: PiggyBankIcon, href: `${data.path}/${FINANCE_SLUG}` },
  ]
  const emblem = data.emblem?.src ?? null
  const vision = data.vision?.text
  const people = data.population?.people
  return (
    <div id="j-app" className="@container">
      <div className="mx-auto max-w-[1120px] px-4 pb-48">
        <section className="flex min-h-[50svh] flex-col items-center justify-center gap-6 py-10 text-center">
          <div className="relative">
            <div className="grid size-28 place-items-center rounded-2xl border bg-emblem p-4 sm:size-36 sm:rounded-3xl sm:p-5">
              {emblem ? <img src={emblem} alt="" className="size-full min-h-0 min-w-0 object-contain" /> : <span className={cn(titleVariants({ size: 'display' }), 'font-normal text-foreground')}>{data.name[0]}</span>}
            </div>
            <div className="absolute bottom-0 left-1/2 w-max -translate-x-1/2 translate-y-1/2"><MyTownBadge code={data.code} /></div>
          </div>
          <div className="flex flex-col items-center gap-2">
            <Title size="h1" as="h1">{data.name}</Title>
            {vision ? <p className="max-w-[36em] text-base leading-snug text-muted-foreground">{vision}</p> : null}
            <div className="mt-1 flex flex-wrap justify-center gap-x-4 gap-y-2 whitespace-nowrap text-xs text-muted-foreground sm:gap-x-6 sm:text-sm">
              <span className="inline-flex items-center gap-1 sm:gap-2"><MapPinIcon className="size-3.5 sm:size-4" aria-hidden="true" />{data.prefecturePath ? <Button variant="link" size="inline" nativeButton={false} render={<Link href={data.prefecturePath} />}>{data.prefecture}</Button> : data.prefecture}</span>
              {people ? <span className="inline-flex items-center gap-1 sm:gap-2"><UsersIcon className="size-3.5 sm:size-4" aria-hidden="true" /><span className="sr-only">人口 </span>{formatPeople(people)}</span> : null}
              {data.officialUrl ? <span className="inline-flex items-center gap-1 sm:gap-2"><GlobeIcon className="size-3.5 sm:size-4" aria-hidden="true" /><Button variant="link" size="inline" nativeButton={false} render={<a href={data.officialUrl} target="_blank" rel="noopener" />}>公式サイト</Button></span> : null}
            </div>
          </div>
          <nav aria-label="まちのことを見る" className="grid w-full max-w-[880px] grid-cols-2 gap-3 sm:grid-cols-5">
            <Card interactive render={<Link href={`${data.path}/assembly`} />} className="max-sm:col-span-2">
              <CardContent className="flex flex-col items-start gap-1">
                <ChatsCircleIcon className="size-5 text-muted-foreground" aria-hidden="true" />
                <CardTitle size="headline" as="span">議会</CardTitle>
                <span className="text-xs text-muted-foreground">議会で話されていること</span>
              </CardContent>
            </Card>
            {doors.map((d) => (
              <Card key={d.key} interactive render={<Link href={d.href} onClick={() => setOpening(d.key)} aria-busy={opening === d.key || undefined} />}>
                <CardContent className="flex flex-col items-start gap-1">
                  {opening === d.key ? <Spinner className="size-5 text-primary" /> : <d.icon className="size-5 text-muted-foreground" aria-hidden="true" />}
                  <CardTitle size="headline" as="span">{d.label}</CardTitle>
                  <span className="text-xs text-muted-foreground">{d.sub}</span>
                </CardContent>
              </Card>
            ))}
          </nav>
        </section>
        <Separator />
        <AssistantPanel sitekey={sitekey} context={() => ask.current?.describe()} />
      </div>
    </div>
  )
}
