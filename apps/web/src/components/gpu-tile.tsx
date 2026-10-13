import { memo } from 'react'

import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { fmtBytes } from '@/lib/format'
import { gpuUsers, shortModel } from '@/lib/fleet'
import { Link } from '@/lib/router'
import type { Gpu } from '@/lib/types'
import { cn } from '@/lib/utils'

const pctOf = (used: number | null, total: number | null) => (used != null && total ? (used * 100) / total : null)

/** 「#0 RTX 3090：使用率 85%，記憶體 20.1 GB / 24 GB，alice」 — the tile's accessible name and tooltip. */
export function gpuSummary(g: Gpu): string {
  const mem = pctOf(g.mem_used_bytes, g.mem_total_bytes)
  const who = gpuUsers(g).map((u) => u.user)
  return [
    `#${g.index ?? '?'} ${shortModel(g.name)}`,
    g.util_pct == null ? '沒有資料' : `使用率 ${Math.round(g.util_pct)}%`,
    mem == null ? null : `記憶體 ${fmtBytes(g.mem_used_bytes, 1)} / ${fmtBytes(g.mem_total_bytes, 0)}`,
    g.idle ? '空閒' : who.length ? `使用中：${who.join('、')}` : null,
  ]
    .filter(Boolean)
    .join('，')
}

function Bar({ value, tone }: { value: number | null; tone: string }) {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-track" aria-hidden="true">
      <span
        className="block h-full rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none"
        style={{ width: `${Math.max(0, Math.min(100, value ?? 0))}%`, background: tone }}
      />
    </span>
  )
}

/**
 * One GPU at a glance: index, who is on it (or 空), utilization and memory bars. Idle cards are green. The details
 * are in the tooltip; the tile links to the host page's GPU section.
 */
export const GpuTile = memo(function GpuTile({ host, gpu, className }: { host: string; gpu: Gpu; className?: string }) {
  const mem = pctOf(gpu.mem_used_bytes, gpu.mem_total_bytes)
  const users = gpuUsers(gpu)
  const unknown = gpu.util_pct == null
  const summary = gpuSummary(gpu)
  return (
    <li className="min-w-0">
      <Tooltip>
        <TooltipTrigger asChild>
          <Link
            to={`/hosts/${encodeURIComponent(host)}#gpu`}
            aria-label={`${host} ${summary}`}
            data-testid={`gpu-${host}-${gpu.index ?? gpu.uuid}`}
            data-idle={gpu.idle || undefined}
            className={cn(
              'flex min-w-0 flex-col gap-1 rounded-md border px-1.5 py-1 text-[11px] leading-tight transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              gpu.idle ? 'border-ok/40 bg-ok-soft hover:border-ok' : unknown ? 'border-dashed bg-muted/40' : 'bg-card hover:border-primary/50',
              className,
            )}
          >
            <span className="flex min-w-0 items-baseline justify-between gap-1">
              <span className="num font-semibold text-muted-foreground">{gpu.index ?? '?'}</span>
              <span className={cn('min-w-0 truncate font-medium', gpu.idle ? 'text-ok-ink' : unknown && 'text-muted-foreground')}>
                {gpu.idle ? '空' : unknown ? 'N/A' : (users[0]?.user ?? '—')}
                {users.length > 1 && <span className="text-muted-foreground">+{users.length - 1}</span>}
              </span>
            </span>
            <Bar value={gpu.util_pct} tone={gpu.idle ? 'var(--ok)' : 'var(--primary)'} />
            <Bar value={mem} tone={mem != null && mem >= 90 ? 'var(--warn)' : 'var(--chart-2)'} />
          </Link>
        </TooltipTrigger>
        <TooltipContent className="max-w-64 flex-col items-start gap-0.5">
          <span className="font-medium">
            #{gpu.index ?? '?'} {shortModel(gpu.name)}
          </span>
          <span className="num">
            使用率 {gpu.util_pct == null ? '—' : `${Math.round(gpu.util_pct)}%`} · 記憶體 {fmtBytes(gpu.mem_used_bytes, 1)} / {fmtBytes(gpu.mem_total_bytes, 0)}
            {gpu.temp_c != null && ` · ${Math.round(gpu.temp_c)}°C`}
          </span>
          {users.length > 0 ? (
            users.map((u) => (
              <span key={u.user} className="num">
                {u.user}：{[...new Set(u.procs)].join('、')}（{fmtBytes(u.mem, 1)}）
              </span>
            ))
          ) : (
            <span>{gpu.idle ? '空閒，可以使用' : '沒有可辨識的程序'}</span>
          )}
        </TooltipContent>
      </Tooltip>
    </li>
  )
})

/** Legend for the two bars of a tile. */
export function GpuTileLegend({ className }: { className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-3 text-xs text-muted-foreground', className)}>
      <span className="inline-flex items-center gap-1">
        <span className="h-1.5 w-3 rounded-full bg-primary" aria-hidden="true" /> 使用率
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="h-1.5 w-3 rounded-full bg-chart-2" aria-hidden="true" /> 記憶體
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="size-2.5 rounded-sm border border-ok/40 bg-ok-soft" aria-hidden="true" /> 空閒
      </span>
    </span>
  )
}
