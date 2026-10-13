import { useQuery } from '@tanstack/react-query'
import { ChartColumnBig, CircleDashed, Cpu, Download, LayoutGrid, Rows3, Search, Server, ServerOff, TriangleAlert } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from '@/lib/router'

import { GpuTile, GpuTileLegend } from '@/components/gpu-tile'
import { IconButton } from '@/components/hint'
import { PageHeader, TableWrap } from '@/components/page'
import { TabbedPage, type TabDef } from '@/components/route-tabs'
import AnimatedToggle from '@/components/smoothui/animated-toggle'
import { SortHead } from '@/components/sort-head'
import { EmptyState, ErrorState, SkeletonCards } from '@/components/states'
import { Meter, StatusDot } from '@/components/status'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useSort } from '@/hooks/use-sort'
import { api } from '@/lib/api'
import { byZone, fleet, type FleetHost } from '@/lib/fleet'
import type { GpuBoard, Host } from '@/lib/types'
import { cn } from '@/lib/utils'
import UsageStats from '@/views/host-stats'

const TABS: TabDef[] = [
  { id: 'hosts', label: '主機', icon: Server },
  { id: 'stats', label: '使用統計', icon: ChartColumnBig },
]

/** 主機: which GPUs are free right now and who is on the others (cards or a dense table), plus 使用統計. */
export default function HostsPage() {
  return <TabbedPage title="主機" tabs={TABS} render={(tab) => (tab === 'stats' ? <UsageStats /> : <HostBoard />)} />
}

/** Every GPU of the selection as one bar: in use | free | unavailable (offline, driver trouble). */
function GpuStrip({ rows, hostsUp, hostsTotal }: { rows: FleetHost[]; hostsUp: number; hostsTotal: number }) {
  const total = rows.reduce((n, r) => n + r.gpuTotal, 0)
  const busy = rows.reduce((n, r) => n + r.busy, 0)
  const free = rows.reduce((n, r) => n + r.free, 0)
  const away = Math.max(0, total - busy - free)
  const w = (n: number) => `${total ? (n / total) * 100 : 0}%`
  const parts = [
    { n: busy, label: '使用中', bar: 'bg-primary' },
    { n: free, label: '有空', bar: 'bg-ok' },
    { n: away, label: '無法使用', bar: 'bg-muted-foreground/30' },
  ]
  return (
    <section aria-label="GPU 摘要" data-testid="gpu-strip" className="mb-5 rounded-lg border bg-card px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1">
        <p className="flex items-baseline gap-1.5">
          <span className="num text-2xl font-semibold tracking-tight text-ok-ink" data-testid="gpu-free">
            {free}
          </span>
          <span className="text-sm text-muted-foreground">
            / <span className="num">{total}</span> 張 GPU 有空
          </span>
        </p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {parts.map((p) => (
            <li key={p.label} className="inline-flex items-center gap-1.5">
              <span className={cn('size-2 rounded-full', p.bar)} aria-hidden="true" />
              {p.label} <span className="num font-medium">{p.n}</span>
            </li>
          ))}
        </ul>
        <p className="inline-flex items-center gap-1.5 text-sm text-muted-foreground sm:ml-auto">
          <Server className="size-3.5" aria-hidden="true" />
          在線 <span className="num font-medium text-foreground">{hostsUp}</span> / <span className="num">{hostsTotal}</span> 台
        </p>
      </div>
      <div
        className="mt-2.5 flex h-2 overflow-hidden rounded-full bg-track"
        role="img"
        aria-label={`GPU 共 ${total} 張：使用中 ${busy}、有空 ${free}、無法使用 ${away}`}
      >
        {parts.map((p) => (
          <span key={p.label} className={cn('h-full transition-[width] duration-500 ease-out motion-reduce:transition-none', p.bar)} style={{ width: w(p.n) }} />
        ))}
      </div>
    </section>
  )
}

/** Why a host shows no cards: offline, nvidia-smi failing, no data yet, not monitored, or no GPU at all. */
function NoCards({ r }: { r: FleetHost }) {
  const h = r.host
  const cls = 'flex items-center gap-2 rounded-md border px-2.5 py-2 text-xs'
  if (r.state === 'down') {
    return (
      <p className={cn(cls, 'border-destructive/30 bg-crit-soft text-destructive')}>
        <ServerOff className="size-3.5 shrink-0" aria-hidden="true" /> 離線
      </p>
    )
  }
  if (r.board?.up && r.board.nvidia_ok === false) {
    return (
      <p className={cn(cls, 'border-warn/40 bg-warn-soft text-warn-ink')}>
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden="true" /> nvidia-smi 異常，GPU 狀態不明
      </p>
    )
  }
  if (!h.gpu_summary && h.facts_at) {
    return (
      <p className={cn(cls, 'bg-muted/40 text-muted-foreground')}>
        <Cpu className="size-3.5 shrink-0" aria-hidden="true" /> 純 CPU 主機
      </p>
    )
  }
  return (
    <p className={cn(cls, 'bg-muted/40 text-muted-foreground')}>
      <CircleDashed className="size-3.5 shrink-0" aria-hidden="true" /> {!h.monitored ? '未監控' : '尚無資料'}
    </p>
  )
}

function FreeBadge({ r }: { r: FleetHost }) {
  if (!r.gpuTotal) return null
  const known = r.gpus.length > 0
  return (
    <span
      data-testid={`host-free-${r.host.name}`}
      className={cn(
        'num inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-medium',
        !known ? 'bg-muted text-muted-foreground' : r.free > 0 ? 'bg-ok-soft text-ok-ink' : 'bg-secondary text-muted-foreground',
      )}
      title={known ? `${r.free} 張空閒，共 ${r.gpuTotal} 張` : `共 ${r.gpuTotal} 張，目前狀態不明`}
    >
      {known ? (
        <>
          <span className="text-sm font-semibold">{r.free}</span>
          <span className="opacity-80">/ {r.gpuTotal} 空</span>
        </>
      ) : (
        <>— / {r.gpuTotal}</>
      )}
    </span>
  )
}

/** A host as a card: every GPU as a tile, then small CPU / RAM / disk meters. */
function HostCard({ r }: { r: FleetHost }) {
  const h = r.host
  const s = h.status
  const href = `/hosts/${encodeURIComponent(h.name)}`
  return (
    <li data-testid={`host-card-${h.name}`} className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <StatusDot state={r.state} />
            <Link to={href} className="truncate font-semibold hover:underline focus-visible:underline">
              {h.name}
            </Link>
          </div>
          <p className="mt-0.5 truncate pl-4 text-xs text-muted-foreground">{h.gpu_summary || (h.facts_at ? 'CPU' : '尚未收集')}</p>
        </div>
        <FreeBadge r={r} />
      </div>
      {r.gpus.length > 0 ? (
        <ul className={cn('grid gap-1.5', r.gpus.length === 3 ? 'grid-cols-3' : 'grid-cols-4')} aria-label={`${h.name} 的 GPU`}>
          {r.gpus.map((g) => (
            <GpuTile key={g.uuid || g.index} host={h.name} gpu={g} />
          ))}
        </ul>
      ) : (
        <NoCards r={r} />
      )}
      {s?.up && (
        <dl className="mt-auto grid grid-cols-3 gap-2 border-t pt-2.5 text-[11px]">
          {(
            [
              ['CPU', s.cpu_pct],
              ['記憶體', s.mem_pct],
              ['磁碟', s.root_pct],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="min-w-0">
              <dt className="text-muted-foreground">{k}</dt>
              <dd>
                <Meter label={`${h.name} ${k}`} value={v} className="gap-1" />
              </dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  )
}

type TableRowT = {
  name: string
  zone: string
  r: FleetHost
  free: number | null
  gpu: number | null
  cpu: number | null
  mem: number | null
  disk: number | null
  users: string
}

/** The dense view: one sortable row per host. */
function HostTable({ rows }: { rows: FleetHost[] }) {
  const navigate = useNavigate()
  const data = useMemo<TableRowT[]>(
    () =>
      rows.map((r) => ({
        name: r.host.name,
        zone: r.zone,
        r,
        free: r.gpus.length ? r.free : null,
        gpu: r.host.status?.gpu_util_avg ?? null,
        cpu: r.host.status?.cpu_pct ?? null,
        mem: r.host.status?.mem_pct ?? null,
        disk: r.host.status?.root_pct ?? null,
        users: r.gpuUsers.join('、'),
      })),
    [rows],
  )
  const sort = useSort(data, 'zone', 'asc')
  const head = (k: keyof TableRowT & string, label: string, className?: string) => (
    <SortHead active={sort.key === k} dir={sort.dir} onClick={() => sort.toggle(k)} className={className}>
      {label}
    </SortHead>
  )
  return (
    <TableWrap>
      <Table className="min-w-[960px]" data-testid="host-table">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {head('name', '主機', 'sticky left-0 z-10 bg-muted')}
            {head('zone', '區域')}
            <TableHead>GPU</TableHead>
            {head('free', '有空')}
            <TableHead>GPU 使用者</TableHead>
            {head('gpu', 'GPU 平均', 'w-32')}
            {head('cpu', 'CPU', 'w-32')}
            {head('mem', '記憶體', 'w-32')}
            {head('disk', '磁碟', 'w-32')}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sort.sorted.map((t) => {
            const up = t.r.state === 'up'
            return (
              <TableRow
                key={t.name}
                data-testid={`host-row-${t.name}`}
                className="group cursor-pointer"
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a,button')) return
                  navigate(`/hosts/${encodeURIComponent(t.name)}`)
                }}
              >
                <TableCell className="sticky left-0 z-10 bg-card group-hover:bg-muted">
                  <span className="flex items-center gap-2">
                    <StatusDot state={t.r.state} />
                    <Link to={`/hosts/${encodeURIComponent(t.name)}`} className="font-medium hover:underline focus-visible:underline">
                      {t.name}
                    </Link>
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">{t.zone}</TableCell>
                <TableCell className="text-xs">{t.r.host.gpu_summary || <span className="text-muted-foreground">—</span>}</TableCell>
                <TableCell>
                  <FreeBadge r={t.r} />
                </TableCell>
                <TableCell className="max-w-48 truncate text-xs" title={t.users || undefined}>
                  {t.users || <span className="text-muted-foreground">—</span>}
                </TableCell>
                {up ? (
                  <>
                    <TableCell>
                      {t.r.gpuTotal ? <Meter label={`${t.name} GPU 平均`} value={t.gpu} tone="info" /> : <span className="text-xs text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <Meter label={`${t.name} CPU`} value={t.cpu} />
                    </TableCell>
                    <TableCell>
                      <Meter label={`${t.name} 記憶體`} value={t.mem} />
                    </TableCell>
                    <TableCell>
                      <Meter label={`${t.name} 磁碟`} value={t.disk} />
                    </TableCell>
                  </>
                ) : (
                  <TableCell colSpan={4} className={cn('text-xs', t.r.state === 'down' ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                    {t.r.state === 'down' ? '離線' : !t.r.host.monitored ? '未監控' : '尚無資料'}
                  </TableCell>
                )}
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </TableWrap>
  )
}

/** All zones or one: a segmented row of filter buttons (scrolls sideways on phones). */
function ZoneFilter({ zones, value, onChange }: { zones: string[]; value: string; onChange: (z: string) => void }) {
  if (zones.length < 2) return null
  return (
    <div role="group" aria-label="區域" className="-mx-1 flex max-w-full overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="inline-flex shrink-0 rounded-md bg-muted p-0.5">
        {['all', ...zones].map((z) => (
          <button
            key={z}
            type="button"
            aria-pressed={value === z}
            data-testid={`zone-${z}`}
            onClick={() => onChange(z)}
            className={cn(
              'h-7 rounded-[5px] px-2.5 text-sm font-medium whitespace-nowrap transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              value === z ? 'bg-background text-foreground shadow-xs ring-1 ring-border' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {z === 'all' ? '全部區域' : z}
          </button>
        ))}
      </div>
    </div>
  )
}

function HostBoard() {
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'table' ? 'table' : 'cards'
  const zone = params.get('zone') ?? 'all'
  const freeOnly = params.get('free') === '1'
  const [q, setQ] = useState(params.get('q') ?? '')
  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v === null) next.delete(k)
    else next.set(k, v)
    setParams(next, { replace: true })
  }
  const hosts = useQuery({ queryKey: ['hosts'], queryFn: () => api.get<Host[]>('/api/hosts'), refetchInterval: 30_000 })
  const gpus = useQuery({ queryKey: ['gpus'], queryFn: () => api.get<GpuBoard>('/api/metrics/gpus'), refetchInterval: 15_000 })

  const all = useMemo(() => (hosts.data ? fleet(hosts.data, gpus.data) : []), [hosts.data, gpus.data])
  const zones = useMemo(() => [...new Set(all.map((r) => r.zone))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })), [all])
  const inZone = useMemo(() => all.filter((r) => zone === 'all' || r.zone === zone), [all, zone])
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return inZone
      .filter((r) => !freeOnly || r.free > 0)
      .filter(
        (r) =>
          !needle ||
          r.host.name.toLowerCase().includes(needle) ||
          (r.host.gpu_summary ?? '').toLowerCase().includes(needle) ||
          r.gpuUsers.some((u) => u.toLowerCase().includes(needle)),
      )
  }, [inZone, freeOnly, q])

  return (
    <>
      <PageHeader title="主機">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <ZoneFilter zones={zones} value={zone} onChange={(z) => set('zone', z === 'all' ? null : z)} />
          <div className="flex items-center gap-2">
            <AnimatedToggle id="free-only" size="sm" checked={freeOnly} onChange={(v) => set('free', v ? '1' : null)} />
            <Label htmlFor="free-only">只看有空 GPU</Label>
          </div>
          <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:w-56 sm:flex-none">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                aria-label="搜尋主機、GPU 型號或使用者"
                placeholder="主機、型號或使用者"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                className="h-8 pl-8"
              />
            </div>
            <div role="group" aria-label="顯示方式" className="inline-flex shrink-0 rounded-md border p-0.5">
              <IconButton
                label="卡片"
                aria-pressed={view === 'cards'}
                size="icon-xs"
                className={cn(view === 'cards' && 'bg-muted text-foreground')}
                onClick={() => set('view', null)}
                data-testid="view-cards"
              >
                <LayoutGrid />
              </IconButton>
              <IconButton
                label="表格"
                aria-pressed={view === 'table'}
                size="icon-xs"
                className={cn(view === 'table' && 'bg-muted text-foreground')}
                onClick={() => set('view', 'table')}
                data-testid="view-table"
              >
                <Rows3 />
              </IconButton>
            </div>
            <IconButton label="匯出 CSV" variant="outline" className="shrink-0" asChild>
              <a href="/api/hosts.csv" download>
                <Download />
              </a>
            </IconButton>
          </div>
        </div>
      </PageHeader>

      {hosts.isError && !hosts.data ? (
        <ErrorState error={hosts.error} onRetry={() => void hosts.refetch()} />
      ) : !hosts.data ? (
        <SkeletonCards count={6} className="lg:grid-cols-3" />
      ) : (
        <>
          {gpus.isError && <ErrorState error={gpus.error} className="mb-4" />}
          <GpuStrip rows={inZone} hostsUp={inZone.filter((r) => r.state === 'up').length} hostsTotal={inZone.length} />
          {rows.length === 0 ? (
            <EmptyState title={all.length === 0 ? '尚未新增主機' : freeOnly && !q.trim() ? '目前沒有空的 GPU' : '沒有符合條件的主機'}>
              {all.length === 0 ? (
                '管理員在「主機管理」新增主機後會列在這裡。'
              ) : freeOnly && !q.trim() ? (
                <>
                  所有 GPU 都在使用中，稍後再看看。需要長期使用其他主機請到
                  <Link to="/apply" className="mx-1 font-medium text-primary hover:underline">
                    申請
                  </Link>
                  。
                </>
              ) : (
                '試著清除搜尋字詞或切換區域。'
              )}
            </EmptyState>
          ) : view === 'table' ? (
            <HostTable rows={rows} />
          ) : (
            <div className="flex flex-col gap-6">
              {byZone(rows).map(([z, list], i) => {
                const free = list.reduce((n, r) => n + r.free, 0)
                const total = list.reduce((n, r) => n + r.gpuTotal, 0)
                return (
                  <section key={z} aria-labelledby={`zone-${z}-title`} data-testid={`zone-section-${z}`}>
                    <div className="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h2 id={`zone-${z}-title`} className="text-base font-semibold">
                        {z}
                      </h2>
                      <span className="num text-xs text-muted-foreground">
                        {list.length} 台{total > 0 && ` · ${free} / ${total} 張 GPU 有空`}
                      </span>
                      {i === 0 && <GpuTileLegend className="ml-auto hidden sm:inline-flex" />}
                    </div>
                    <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] items-stretch gap-3">
                      {list.map((r) => (
                        <HostCard key={r.host.name} r={r} />
                      ))}
                    </ul>
                  </section>
                )
              })}
            </div>
          )}
        </>
      )}
    </>
  )
}
