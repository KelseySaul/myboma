import { Button as ButtonPrimitive } from "@base-ui/react/button"
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "group/button inline-flex shrink-0 touch-manipulation items-center justify-center rounded-lg border text-sm font-medium whitespace-nowrap transition-[background-color,border-color,color,box-shadow,transform] duration-150 outline-none select-none focus-visible:ring-3 focus-visible:ring-violet-600/25 focus-visible:border-violet-600 active:translate-y-px disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 cursor-pointer",
  {
    variants: {
      // Flat and solid, as in the carpooling app: colour says what a button
      // does, not decoration. One primary per view; everything else is quieter.
      variant: {
        // Primary: the one main action in a view
        default:
          "bg-[#5B21B6] text-white border-transparent shadow-xs hover:bg-violet-800 dark:bg-violet-600 dark:hover:bg-violet-500",

        // Outlined: secondary actions next to a primary
        outline:
          "bg-white text-zinc-900 border-zinc-200 shadow-2xs hover:bg-zinc-50 aria-expanded:bg-zinc-50 dark:bg-white/[0.04] dark:text-zinc-100 dark:border-white/12 dark:hover:bg-white/[0.08]",

        // Secondary: soft brand tint for supporting actions
        secondary:
          "bg-violet-50 text-violet-800 border-transparent hover:bg-violet-100 dark:bg-violet-500/15 dark:text-violet-200 dark:hover:bg-violet-500/25",

        // Ghost: toolbar and icon-only actions
        ghost:
          "bg-transparent border-transparent text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 aria-expanded:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100",

        // Destructive: soft red, so it reads as serious without shouting
        destructive:
          "bg-red-50 text-red-700 border-transparent hover:bg-red-100 focus-visible:ring-red-500/25 focus-visible:border-red-500 dark:bg-red-500/15 dark:text-red-300 dark:hover:bg-red-500/25",

        // Success: confirming money or completion
        success:
          "bg-emerald-600 text-white border-transparent shadow-xs hover:bg-emerald-700 focus-visible:ring-emerald-500/25 focus-visible:border-emerald-600",

        // Kept as an alias of the primary for older call sites
        indigo:
          "bg-[#5B21B6] text-white border-transparent shadow-xs hover:bg-violet-800 dark:bg-violet-600 dark:hover:bg-violet-500",

        link: "bg-transparent border-transparent text-violet-700 underline-offset-4 hover:underline dark:text-violet-400",
      },
      size: {
        default: "h-9 gap-2 px-3.5",
        xs: "h-7 gap-1 rounded-md px-2 text-xs [&_svg:not([class*='size-'])]:size-3",
        sm: "h-8 gap-1.5 rounded-lg px-3 text-xs [&_svg:not([class*='size-'])]:size-3.5",
        lg: "h-10 gap-2 rounded-lg px-4 text-sm font-semibold",
        icon: "size-9 rounded-lg",
        "icon-xs": "size-7 rounded-md [&_svg:not([class*='size-'])]:size-3",
        "icon-sm": "size-8 rounded-lg [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-10 rounded-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return (
    <ButtonPrimitive
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
