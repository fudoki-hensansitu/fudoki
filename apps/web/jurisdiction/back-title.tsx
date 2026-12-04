// 自治体の頁の帯の左（戻る矢印と頁の名前）。予算・決算・事業・財政の帯（app/app-page.tsx）と議会の帯（assembly/page.tsx）が使う。
// 矢印と名前を1つのリンクにし、文字を押してもまちの頁へ戻れるようにする（2026-12-04 yuito「戻るリンクは文字含めて全体をクリック要素にするべき。iconと文字離れすぎ」）。
// 矢印の絵の端をヘッダーのロゴと同じ縦の線に置くため、押せる枠は左へ -ml-2 だけはみ出させる
import { CaretLeftIcon } from '@phosphor-icons/react'
import { Title } from '@/components/ui/title'
import { Link } from '../nav/link'

export function BackTitle({ href, town, title }: { href: string; town: string; title: string }) {
  return (
    <Link href={href} aria-label={`${town}へ戻る`} className="group -ml-2 flex h-9 min-w-0 items-center gap-1 rounded-full px-2 no-underline">
      <CaretLeftIcon className="size-5 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden="true" />
      <Title size="headline" as="h1" className="min-w-0 truncate">{title}</Title>
    </Link>
  )
}
