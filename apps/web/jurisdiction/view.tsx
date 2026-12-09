import './jurisdiction.css'
import * as React from 'react'
import { useRouter } from '@void/react'
import { Link } from '../nav/link'
import { RequestTown } from '../nav/request-town'
import type { JurisdictionProps } from '../pages/[prefecture]/_loader'
import { Skeleton } from '@/components/ui/skeleton'
import { Title } from '@/components/ui/title'
import { AppPage } from './app/app-page'
import { Resources } from './app/resource'

export function JurisdictionView(props: JurisdictionProps) {
  if (props.kind === 'empty')
    return (
      <main className="j-static">
        <Title size="h1">{props.entry.name}</Title>
        <p>この自治体の決算は、風土記にまだ収録されていません。</p>
        {props.neighbors.length ? (
          <>
            <Title size="h2" className="mt-8">同じ都道府県で収録している自治体</Title>
            <p>
              {props.neighbors.map((n, i) => (
                <span key={n.code}>
                  {i ? '・' : ''}
                  <Link href={n.path}>{n.name}</Link>
                </span>
              ))}
            </p>
          </>
        ) : null}
        <p>
          <RequestTown />
        </p>
        <p>
          <Link href="/towns">ほかのまちを探す</Link>
        </p>
      </main>
    )
  return (
    <div id="j-app">
      <AppHost key={props.data.code} {...props} />
    </div>
  )
}

function AppHost(props: Extract<JurisdictionProps, { kind: 'page' }>) {
  const [res] = React.useState(() => new Resources())
  if (!props.snapshot) return <Reload />
  return <AppPage res={res} data={props.data} snapshot={props.snapshot} flow={props.flow} setsu={props.setsu} sitekey={props.sitekey} initialProject={props.project} initialProjectFull={props.projectFull} initialTab={props.tab} questions={props.questions} />
}

const RELOAD_MAX_MS = 30_000

function Reload() {
  const router = useRouter()
  const [wait, setWait] = React.useState(1000)
  React.useEffect(() => {
    const timer = setTimeout(() => void router.refresh({ preserveState: true, preserveScroll: true }).catch(() => {}).finally(() => setWait((w) => Math.min(w * 2, RELOAD_MAX_MS))), wait)
    return () => clearTimeout(timer)
  }, [router, wait])
  return <AppSkeleton />
}

function AppSkeleton() {
  return (
    <div className="mx-auto flex max-w-[1120px] flex-col gap-3 px-4 py-7" aria-busy="true" aria-label="読み込み中">
      <Skeleton className="h-[108px] rounded-2xl" />
      <Skeleton className="h-12 rounded-lg" />
      <Skeleton className="h-28 rounded-2xl" />
      <Skeleton className="h-48 rounded-2xl" />
    </div>
  )
}
