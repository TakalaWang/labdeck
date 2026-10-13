import { CircleCheck, CircleHelp, CircleX, TriangleAlert, type LucideIcon } from 'lucide-react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { HEALTH_STATUS } from '@/lib/labels'
import type { HealthCheck, HealthStatus } from '@/lib/types'
import { cn } from '@/lib/utils'

const HEALTH_ICON: Record<HealthStatus, { icon: LucideIcon; className: string }> = {
  ok: { icon: CircleCheck, className: 'text-ok' },
  warn: { icon: TriangleAlert, className: 'text-warn' },
  bad: { icon: CircleX, className: 'text-destructive' },
  unknown: { icon: CircleHelp, className: 'text-muted-foreground/60' },
}

/** Checks that need someone: bad first, then warn. */
const problems = (checks: HealthCheck[]) =>
  [...checks.filter((c) => c.status === 'bad'), ...checks.filter((c) => c.status === 'warn')]

/** The worst status of a host's checks (unknown only when nothing answered). */
function worst(checks: HealthCheck[]): HealthStatus {
  if (checks.some((c) => c.status === 'bad')) return 'bad'
  if (checks.some((c) => c.status === 'warn')) return 'warn'
  return checks.length && checks.every((c) => c.status === 'unknown') ? 'unknown' : 'ok'
}

/**
 * A host's health as one icon: healthy, or how many items need attention — the items in a tooltip (and in the
 * accessible name). Focusable so keyboard users get the tooltip too.
 */
export function HealthIndicator({ host, checks }: { host: string; checks: HealthCheck[] }) {
  const status = worst(checks)
  const list = problems(checks)
  const { icon: Icon, className } = HEALTH_ICON[status]
  const label =
    status === 'ok'
      ? '健康'
      : status === 'unknown'
        ? '健康狀態不明'
        : `${list.length} 項需要注意：${list.map((c) => `${c.label}（${c.detail}）`).join('；')}`
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${host} ${label}`}
          data-testid={`host-health-${host}`}
          data-status={status}
          className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <Icon className={cn('size-4', className)} aria-hidden="true" />
          {list.length > 0 && <span className={cn('num text-xs font-semibold', status === 'warn' ? 'text-warn-ink' : className)}>{list.length}</span>}
        </button>
      </TooltipTrigger>
      <TooltipContent className="max-w-80 flex-col items-start">
        {list.length === 0 ? (
          <span>{status === 'ok' ? '全部檢查正常' : '監控資料暫時無法取得'}</span>
        ) : (
          <ul className="grid gap-1">
            {list.map((c) => (
              <li key={c.key}>
                <span className="font-medium">{c.label}</span>：{c.detail}
              </li>
            ))}
          </ul>
        )}
      </TooltipContent>
    </Tooltip>
  )
}

/** Every check of one host, icon first (host page). */
export function HealthList({ checks, className }: { checks: HealthCheck[]; className?: string }) {
  return (
    <ul className={cn('grid gap-x-8 gap-y-2 text-sm md:grid-cols-2', className)}>
      {checks.map((c) => {
        const { icon: Icon, className: tone } = HEALTH_ICON[c.status]
        return (
          <li key={c.key} className="flex min-w-0 items-start gap-2" data-testid={`health-${c.key}`} data-status={c.status}>
            <Icon className={cn('mt-0.5 size-4 shrink-0', tone)} role="img" aria-label={HEALTH_STATUS[c.status].label} />
            <span className="min-w-0">
              <span className="font-medium">{c.label}</span>
              <span className="text-muted-foreground"> · {c.detail}</span>
            </span>
          </li>
        )
      })}
    </ul>
  )
}
