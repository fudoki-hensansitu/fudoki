import { ArrowRightIcon } from '@phosphor-icons/react'
import { Link } from '../nav/link'
import { Footer } from '../nav/footer'
import { Emblem } from './town-picker'
import { useRouter } from '@void/react'
import { OtherTowns, AskTown, Intro } from './onboarding'
import { Title } from '@/components/ui/title'

export interface Featured {
  code: string
  name: string
  path: string
  prefecture: string
  vision?: string
  evalYear?: number
}

export interface HomeProps {
  townListLoaded: boolean
  featured: Featured[]
}

function FeaturedTowns({ featured, townListLoaded }: { featured: Featured[]; townListLoaded: boolean }) {
  if (!featured.length && !townListLoaded) return null
  return (
    <section className="mt-10" aria-labelledby="featured-towns">
      <Title size="h3" as="h2" id="featured-towns" className="mb-3">他のまちを見る</Title>
      <OtherTowns className="mb-3" />
      <TownList featured={featured} />
    </section>
  )
}

function TownList({ featured }: { featured: Featured[] }) {
  const items = featured.slice(0, 6)
  if (!items.length) return null
  return (
    <ul className="grid grid-cols-1 gap-x-6 sm:grid-cols-2">
      {items.map((t) => (
        <li key={t.code}>
          <Link href={t.path} className="flex items-center gap-3 rounded-lg px-3 py-3 text-foreground no-underline transition-colors hover:bg-card">
            <Emblem code={t.code} name={t.name} />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-medium">
                {t.name}
                <span className="ml-2 text-xs font-normal text-muted-foreground">{t.prefecture}</span>
              </span>
              {t.vision ? <span className="block truncate text-xs text-muted-foreground">{t.vision}</span> : null}
            </span>
            <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground" />
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function Home({ townListLoaded, featured }: HomeProps) {
  const { visit } = useRouter()
  return (
    <main className="mx-auto flex min-h-[calc(100svh-56px)] w-full max-w-4xl flex-col px-4 pt-10 pb-28 sm:px-8 sm:pt-14 md:min-h-svh md:pb-10">
      <Intro />
      <section aria-labelledby="ask-town">
        <Title size="h3" as="h2" id="ask-town" className="mb-3">まちを選ぶ</Title>
        <AskTown townListLoaded={townListLoaded} onPick={(e) => void visit(e.path)} />
      </section>
      <FeaturedTowns featured={featured} townListLoaded={townListLoaded} />
      <Footer />
    </main>
  )
}
