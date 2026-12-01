import * as React from "react"
import { mergeProps } from "@base-ui/react/merge-props"
import { useRender } from "@base-ui/react/use-render"
import { cn } from "cn"
import { Title } from "./title"

// 押せるカード（頁へ移る・問いを送る・会計を選ぶ）は interactive にし、render で Link や button を渡す。
// 白地に縁、hover と選んだときは縁を緑・地を生成りにし、押すと少し縮む（DESIGN.md の Tokens の選んだ状態）
const interactiveClass =
  "bg-background text-left no-underline ring-border transition-[background-color,box-shadow,scale] duration-150 ease-out hover:bg-accent hover:ring-primary active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-selected:bg-accent data-selected:ring-primary aria-busy:ring-primary disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none motion-reduce:active:scale-100"

function Card({
  className,
  size = "default",
  interactive = false,
  render,
  ...props
}: useRender.ComponentProps<"div"> & {
  size?: "default" | "sm"
  /** 押せるカードにする。要素は render で渡す（<Link href=… />・<button type="button" … />） */
  interactive?: boolean
}) {
  return useRender({
    defaultTagName: "div",
    render,
    props: mergeProps<"div">(
      {
        className: cn(
          "group/card flex flex-col gap-(--card-spacing) overflow-hidden rounded-xl bg-card py-(--card-spacing) text-sm text-card-foreground ring-1 ring-foreground/10 [--card-spacing:--spacing(4)] has-data-[slot=card-footer]:pb-0 has-[>img:first-child]:pt-0 data-[size=sm]:[--card-spacing:--spacing(3)] data-[size=sm]:has-data-[slot=card-footer]:pb-0 *:[img:first-child]:rounded-t-xl *:[img:last-child]:rounded-b-xl",
          interactive && interactiveClass,
          className
        ),
      },
      props
    ),
    // state は data-slot・data-size になる
    state: { slot: "card", size },
  })
}

function CardHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-header"
      className={cn(
        "group/card-header @container/card-header grid auto-rows-min items-start gap-1 rounded-t-xl px-(--card-spacing) has-data-[slot=card-action]:grid-cols-[1fr_auto] has-data-[slot=card-description]:grid-rows-[auto_auto] [.border-b]:pb-(--card-spacing)",
        className
      )}
      {...props}
    />
  )
}

// 既定は h3。小さな札（扉など）は size="headline"、見出しでない札の名前は as="span" にする
function CardTitle({ size = "h3", ...props }: React.ComponentProps<typeof Title>) {
  return <Title size={size} data-slot="card-title" {...props} />
}

function CardDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-description"
      className={cn("text-sm text-muted-foreground", className)}
      {...props}
    />
  )
}

function CardAction({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-action"
      className={cn(
        "col-start-2 row-span-2 row-start-1 self-start justify-self-end",
        className
      )}
      {...props}
    />
  )
}

function CardContent({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-content"
      className={cn("px-(--card-spacing)", className)}
      {...props}
    />
  )
}

function CardFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="card-footer"
      className={cn(
        "flex items-center rounded-b-xl border-t bg-muted/50 p-(--card-spacing)",
        className
      )}
      {...props}
    />
  )
}

export {
  Card,
  CardHeader,
  CardFooter,
  CardTitle,
  CardAction,
  CardDescription,
  CardContent,
}
