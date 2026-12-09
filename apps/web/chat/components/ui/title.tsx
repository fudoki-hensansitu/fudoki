import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const titleVariants = cva("font-semibold", {
  variants: {
    size: {
      h1: "text-[28px] leading-[1.35] tracking-[0.02em] sm:text-[32px]",
      h2: "text-2xl leading-snug",
      h3: "text-xl leading-snug",
      headline: "text-base",
      display: "text-[40px] leading-none sm:text-5xl",
      hero: "text-(length:--text-display) leading-(--line-height-display) tracking-[0.02em]",
      section: "text-(length:--text-h2) leading-(--line-height-heading) tracking-[0.02em]",
    },
  },
  defaultVariants: { size: "h2" },
})

const TAG = { h1: "h1", h2: "h2", h3: "h3", headline: "h4", display: "p", hero: "h1", section: "h2" } as const

type TitleProps = React.ComponentProps<"h2"> &
  VariantProps<typeof titleVariants> & {
    as?: "h1" | "h2" | "h3" | "h4" | "p" | "div" | "span"
  }

function Title({ size, as, className, ...props }: TitleProps) {
  const Tag = as ?? TAG[size ?? "h2"]
  return <Tag data-slot="title" className={cn(titleVariants({ size }), className)} {...props} />
}

export { Title, titleVariants }
