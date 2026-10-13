'use client'

import { Info } from 'lucide-react'
import { useRef, useState, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Popover as PopoverPrimitive } from 'radix-ui'

import { Button } from '@/components/ui/button'
import { Popover, PopoverContent } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import type { Tone } from '@/lib/labels'
import { cn } from '@/lib/utils'

// Icon-first vocabulary: secondary actions are icon buttons with a tooltip (and an aria-label), statuses are icons
// with their words in a tooltip, and the explanation a page needs sits behind one ⓘ next to its title.

/** A tooltip on any focusable child (the child keeps its own accessible name). */
export function Hint({ label, children, side }: { label: ReactNode; children: ReactElement; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side={side}>{label}</TooltipContent>
    </Tooltip>
  )
}

/** A secondary action as an icon: `label` is its accessible name and its tooltip. Works as an asChild trigger. */
export function IconButton({
  label,
  tooltip,
  variant = 'ghost',
  size = 'icon-sm',
  ...props
}: { label: string; tooltip?: ReactNode } & ComponentProps<typeof Button>) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button variant={variant} size={size} aria-label={label} {...props} />
      </TooltipTrigger>
      <TooltipContent>{tooltip ?? label}</TooltipContent>
    </Tooltip>
  )
}

/**
 * ⓘ next to a title: the explanation opens on hover (mouse) and on click / Enter (touch, keyboard), and stays
 * while the pointer is over it.
 */
export function InfoTip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const hover = (on: boolean) => (e: React.PointerEvent) => {
    if (e.pointerType !== 'mouse') return
    window.clearTimeout(timer.current)
    if (on) setOpen(true)
    else timer.current = window.setTimeout(() => setOpen(false), 150)
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Anchor asChild>
        <button
          type="button"
          aria-label={label}
          aria-expanded={open}
          data-testid="info-tip"
          onClick={(e) => setOpen((o) => ((e.nativeEvent as PointerEvent).pointerType === 'mouse' ? true : !o))}
          onPointerEnter={hover(true)}
          onPointerLeave={hover(false)}
          className={cn(
            'inline-flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            open && 'text-foreground',
            className,
          )}
        >
          <Info className="size-4" aria-hidden="true" />
        </button>
      </PopoverPrimitive.Anchor>
      <PopoverContent
        align="start"
        className="max-w-sm leading-relaxed"
        onPointerEnter={hover(true)}
        onPointerLeave={hover(false)}
        onOpenAutoFocus={(e) => e.preventDefault()}
        data-testid="info-tip-content"
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

const MARK: Record<Tone, string> = {
  ok: 'text-ok',
  warn: 'text-warn',
  crit: 'text-destructive',
  info: 'text-primary',
  muted: 'text-muted-foreground/60',
  neutral: 'text-foreground',
}

/** A status as an icon in its tone; the words are its accessible name and its tooltip. */
export function StatusMark({
  icon: Icon,
  tone,
  label,
  className,
  testId,
}: {
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
  tone: Tone
  label: string
  className?: string
  testId?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span role="img" aria-label={label} data-testid={testId} data-tone={tone} className={cn('inline-flex shrink-0', MARK[tone], className)}>
          <Icon className="size-4" aria-hidden />
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}
