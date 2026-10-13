'use client'

import type { LucideIcon } from 'lucide-react'
import { useEffect, useState } from 'react'

import { cn } from '@/lib/utils'

export type NavSection = { id: string; label: string; icon: LucideIcon }

/**
 * A sticky in-page nav for a long page made of sections (`<section id=…>`): jump links, and the section being read
 * marked as current. Sits under the app header (h-12) and scrolls sideways on phones.
 */
export function SectionNav({ items, label }: { items: NavSection[]; label: string }) {
  const [active, setActive] = useState(items[0]?.id)
  useEffect(() => {
    const seen = new Map<string, boolean>()
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) seen.set(e.target.id, e.isIntersecting)
        const first = items.find((i) => seen.get(i.id))
        if (first) setActive(first.id)
      },
      { rootMargin: '-112px 0px -55% 0px' },
    )
    for (const i of items) {
      const el = document.getElementById(i.id)
      if (el) io.observe(el)
    }
    return () => io.disconnect()
  }, [items])
  return (
    <nav
      aria-label={label}
      className="sticky top-12 z-20 -mx-4 mb-6 border-b bg-background/90 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/75 sm:-mx-6 sm:px-6"
    >
      <ul className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {items.map((i) => {
          const on = i.id === active
          return (
            <li key={i.id}>
              <a
                href={`#${i.id}`}
                aria-current={on ? 'location' : undefined}
                data-testid={`section-link-${i.id}`}
                onClick={() => setActive(i.id)}
                className={cn(
                  'relative flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  on ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <i.icon className="size-4" aria-hidden="true" />
                {i.label}
                {on && <span aria-hidden="true" className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-brand" />}
              </a>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
