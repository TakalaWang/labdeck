import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Activity,
  ChartLine,
  CircleCheck,
  CircleDashed,
  Gauge,
  Gpu as GpuIcon,
  HardDrive,
  Hourglass,
  Lock,
  Moon,
  Star,
  Trash2,
  TriangleAlert,
  Users,
  Wrench,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from '@/lib/router'
import { toast } from 'sonner'

import { AddUserToHost, RemoveAccountMenu } from '@/components/account-admin'
import { TimeSeriesChart, type Series } from '@/components/charts'
import { HealthList } from '@/components/health'
import { StatusMark } from '@/components/hint'
import { HostActionsMenu } from '@/components/host-actions'
import { MonitoringChecklist, monitoringComplete, useMonitoringStarts } from '@/components/monitoring-checklist'
import { Facts, PageHeader, Section, TableWrap } from '@/components/page'
import { SectionNav, type NavSection } from '@/components/section-nav'
import AnimatedTabs from '@/components/smoothui/animated-tabs'
import { EmptyState, ErrorState, QueryState, SkeletonRows } from '@/components/states'
import { Meter, Pill, StatusDot } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useJobToast } from '@/hooks/use-job-toast'
import { api, ApiError } from '@/lib/api'
import { dotState, gpuUsers, shortModel } from '@/lib/fleet'
import { fmtBytes, fmtBytesShort, fmtCores, fmtDateTime, fmtNum, fmtPct, fmtRate, fmtRelative } from '@/lib/format'
import { ACCOUNT_IDLE_DAYS, levelTone, TONE_COLOR } from '@/lib/labels'
import { isHeavy, userShares } from '@/lib/load'
import { useAccess } from '@/lib/session'
import type {
  DiskUsage,
  Filesystem,
  FilesystemBoard,
  Gpu,
  GpuBoard,
  HealthBoard,
  HostAccount,
  HostDetail as HostDetailT,
  HostGpuHours,
  HostLoad,
  HostMetrics,
  JobRef,
  SeriesMap,
  UserLoad,
} from '@/lib/types'
import { cn } from '@/lib/utils'

const SECTIONS: NavSection[] = [
  { id: 'spec', label: '規格與狀態', icon: Gauge },
  { id: 'gpu', label: 'GPU', icon: GpuIcon },
  { id: 'users', label: '使用者', icon: Users },
  { id: 'disk', label: '磁碟', icon: HardDrive },
  { id: 'trends', label: '趨勢', icon: ChartLine },
]
const SECTION_CLS = 'scroll-mt-28'

// ---- 規格與狀態 ------------------------------------------------------------------

/** The live numbers of a monitored host. */
function LiveStrip({ h }: { h: HostDetailT }) {
  const s = h.status
  if (!h.monitored) return null
  if (!s || s.up === null) {
    return (
      <p className="mb-4 flex items-center gap-2 rounded-lg border bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
        <CircleDashed className="size-4" aria-hidden="true" /> 監控尚未回報這台主機的狀態。
      </p>
    )
  }
  if (!s.up) {
    return (
      <p className="mb-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-crit-soft px-4 py-3 text-sm font-medium text-destructive">
        <TriangleAlert className="size-4" aria-hidden="true" /> 主機目前離線
      </p>
    )
  }
  return (
    <div className="mb-4 grid gap-x-6 gap-y-3 rounded-lg border bg-card p-4 sm:grid-cols-2 lg:grid-cols-5" data-testid="live-strip">
      {(
        [
          ['CPU', s.cpu_pct],
          ['記憶體', s.mem_pct],
          ['根目錄', s.root_pct],
          ['GPU 平均', s.gpu_util_avg],
        ] as const
      ).map(([label, v]) => (
        <div key={label}>
          <div className="mb-1 text-xs text-muted-foreground">{label}</div>
          <Meter label={label} value={v} tone={label === 'GPU 平均' ? 'info' : undefined} />
        </div>
      ))}
      <div>
        <div className="mb-1 text-xs text-muted-foreground">網路</div>
        <div className="num text-xs">
          ↓ {fmtRate(s.net_rx_bps)} · ↑ {fmtRate(s.net_tx_bps)}
        </div>
      </div>
    </div>
  )
}

/** Admins: the routine checks of this host, 修復 when its monitoring is broken, or the checklist when it never started. */
function AdminHealth({ h }: { h: HostDetailT }) {
  const jobToast = useJobToast()
  const q = useQuery({ queryKey: ['health'], queryFn: () => api.get<HealthBoard>('/api/admin/health'), refetchInterval: 60_000 })
  const repair = useMutation({
    mutationFn: () => api.post<JobRef>(`/api/admin/hosts/${encodeURIComponent(h.name)}/agents`),
    onSuccess: (r) => jobToast(`修復 ${h.name} 的監控`, r.job_id),
  })
  const start = useMonitoringStarts().data?.find(s => s.host === h.name)
  if (!h.monitored || (start && !monitoringComplete(start))) {
    return (
      <div className="mt-6 rounded-lg border border-dashed p-4">
        <h3 className="mb-3 font-medium">開始監控</h3>
        <MonitoringChecklist host={h.name} command={h.bootstrap_command} />
      </div>
    )
  }
  const checks = q.data?.hosts.find((x) => x.host === h.name)?.checks
  const broken = checks?.some((c) => c.key === 'monitoring' && c.status === 'bad')
  return (
    <div className="mt-6" data-testid="host-health">
      <div className="mb-2 flex items-center gap-2">
        <h3 className="font-medium">健康</h3>
        {broken && (
          <Button size="sm" variant="outline" disabled={repair.isPending} onClick={() => repair.mutate()} data-testid="repair-monitoring">
            <Wrench /> 修復
          </Button>
        )}
      </div>
      <div className="rounded-lg border bg-card p-4">
        {q.isError ? <ErrorState error={q.error} /> : !checks ? <SkeletonRows rows={3} /> : <HealthList checks={checks} />}
      </div>
    </div>
  )
}

function SpecSection({ h, isAdmin }: { h: HostDetailT; isAdmin: boolean }) {
  const gpuMismatch = h.gpu_pci_count != null && h.gpu_count != null && h.gpu_pci_count !== h.gpu_count
  const place = [h.room, h.rack, h.psu && `PSU ${h.psu}`].filter(Boolean).join(' / ')
  const items: [string, React.ReactNode][] = [
    ['位址', <span key="a" className="font-mono">{h.address}</span>],
    ['區域', h.group],
    ['OS', [h.os, h.kernel].filter(Boolean).join(' · ') || '—'],
    ['CPU', h.cpu_model ? `${h.cpu_model}${h.cpu_count ? `（${h.cpu_count} threads）` : ''}` : '—'],
    ['記憶體', h.mem_gb != null ? `${fmtNum(h.mem_gb, 1)} GB` : '—'],
    [
      'GPU',
      <span key="gpu" className={cn(gpuMismatch && 'text-warn-ink')}>
        {h.gpu_summary || (h.facts_at ? '無' : '尚未收集')}
        {gpuMismatch && `（lspci 看到 ${h.gpu_pci_count} 張，nvidia-smi 看到 ${h.gpu_count} 張）`}
      </span>,
    ],
    ['NVIDIA', h.nvidia_driver ? `Driver ${h.nvidia_driver} · CUDA ${h.cuda ?? '—'}` : '—'],
    ...((place || isAdmin ? [['位置', place || '—']] : []) as [string, string][]),
    ...((h.notes || isAdmin ? [['備註', <span key="n" className="whitespace-pre-wrap">{h.notes || '—'}</span>]] : []) as [string, React.ReactNode][]),
    [
      '主要使用者',
      h.primary_users.length ? h.primary_users.map((u) => (u.name ? `${u.username}（${u.name}）` : u.username)).join('、') : '—',
    ],
    ['資料時間', h.facts_at ? <span key="t" title={fmtDateTime(h.facts_at)}>{fmtRelative(h.facts_at)}</span> : '尚未收集'],
  ]
  return (
    <Section id="spec" title="規格與狀態" className={SECTION_CLS}>
      <LiveStrip h={h} />
      <Facts className="rounded-lg border bg-card p-4 lg:grid-cols-[max-content_1fr_max-content_1fr]" items={items} />
      {isAdmin && <AdminHealth h={h} />}
    </Section>
  )
}

// ---- GPU ---------------------------------------------------------------------------

function GpuCard({ g }: { g: Gpu }) {
  const memPct = g.mem_total_bytes ? ((g.mem_used_bytes ?? 0) * 100) / g.mem_total_bytes : null
  const users = gpuUsers(g)
  return (
    <li
      data-testid={`gpu-card-${g.index ?? g.uuid}`}
      data-idle={g.idle || undefined}
      className={cn('flex min-w-0 flex-col gap-2.5 rounded-lg border bg-card p-3', g.idle && 'border-ok/50 bg-ok-soft')}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm">
          <span className="num mr-1.5 font-semibold">#{g.index ?? '?'}</span>
          <span className="text-muted-foreground">{shortModel(g.name)}</span>
        </span>
        {g.idle ? (
          <Pill tone="ok">空閒</Pill>
        ) : (
          <span className="num text-xs text-muted-foreground">
            <span className={cn(g.temp_c != null && g.temp_c >= 85 && 'font-medium text-destructive')}>
              {g.temp_c != null ? `${Math.round(g.temp_c)}°C` : '—'}
            </span>
            {' · '}
            {g.power_w != null ? `${Math.round(g.power_w)} W` : '—'}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[3rem_1fr] items-center gap-x-2 gap-y-1.5 text-xs">
        <span className="text-muted-foreground">使用率</span>
        <Meter label={`GPU ${g.index} 使用率`} value={g.util_pct} tone={g.idle ? 'ok' : 'info'} />
        <span className="text-muted-foreground">記憶體</span>
        <Meter
          label={`GPU ${g.index} 記憶體`}
          value={memPct}
          tone={g.idle ? 'ok' : memPct != null && memPct >= 90 ? 'warn' : 'info'}
          valueText={memPct == null ? '—' : `${Math.round(memPct)}%`}
        />
      </div>
      <p className="num -mt-1 text-right text-[11px] text-muted-foreground">
        {fmtBytes(g.mem_used_bytes, 1)} / {fmtBytes(g.mem_total_bytes, 0)}
      </p>
      {users.length > 0 ? (
        <ul className="grid gap-1 border-t pt-2 text-xs">
          {g.processes.map((p) => (
            <li key={p.pid} className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                <span className="font-mono font-medium">{p.user}</span>
                <span className="text-muted-foreground"> · {p.comm} · {p.pid}</span>
              </span>
              <span className="num shrink-0">{fmtBytes(p.mem_bytes, 1)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t pt-2 text-xs text-muted-foreground">{g.idle ? '沒有程序' : '沒有可辨識的程序'}</p>
      )}
    </li>
  )
}

function GpuSection({ h }: { h: HostDetailT }) {
  const board = useQuery({ queryKey: ['gpus'], queryFn: () => api.get<GpuBoard>('/api/metrics/gpus'), refetchInterval: 15_000 })
  const mine = board.data?.hosts.find((x) => x.host === h.name)
  const live = mine?.up ? mine.gpus : []
  const facts = h.facts?.gpus ?? []
  const free = live.filter((g) => g.idle).length
  return (
    <Section
      id="gpu"
      title="GPU"
      className={SECTION_CLS}
      actions={live.length > 0 && <span className="num text-sm text-muted-foreground">{free} / {live.length} 張空閒</span>}
    >
      {live.length > 0 ? (
        <>
          {mine?.nvidia_ok === false && (
            <p className="mb-3 flex items-center gap-2 rounded-lg border border-warn/40 bg-warn-soft px-3 py-2 text-sm text-warn-ink">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" /> nvidia-smi 異常，資料可能不完整。
            </p>
          )}
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-3">
            {live.map((g) => (
              <GpuCard key={g.uuid || g.index} g={g} />
            ))}
          </ul>
        </>
      ) : facts.length === 0 ? (
        <EmptyState title={h.facts_at ? '這台主機沒有 GPU' : '尚未收集硬體資料'} className="py-6" />
      ) : (
        <>
          <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
            <CircleDashed className="size-4" aria-hidden="true" />
            {mine?.nvidia_ok === false ? 'nvidia-smi 異常：以下是最後一次收集到的卡。' : '目前沒有即時資料，以下是最後一次收集到的卡。'}
          </p>
          <TableWrap>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 text-right">#</TableHead>
                  <TableHead>型號</TableHead>
                  <TableHead className="text-right">記憶體</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {facts.map((g) => (
                  <TableRow key={g.uuid || g.index}>
                    <TableCell className="num text-right">{g.index}</TableCell>
                    <TableCell>{g.name}</TableCell>
                    <TableCell className="num text-right">{g.memory_mb != null ? fmtBytes(g.memory_mb * 1024 * 1024, 0) : '—'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableWrap>
        </>
      )}
    </Section>
  )
}

// ---- 使用者 --------------------------------------------------------------------------

const idle = (a: HostAccount) => !a.last_active || Date.now() - new Date(a.last_active).getTime() > ACCOUNT_IDLE_DAYS * 86_400_000

/** An account's state as an icon (members: 活躍／閒置／鎖定; admins also the portal's own pending states). */
function AccountState({ a, isAdmin }: { a: HostAccount; isAdmin: boolean }) {
  if (isAdmin && a.desired === 'absent') return <StatusMark icon={Trash2} tone={a.exists ? 'warn' : 'muted'} label={a.exists ? '待刪除' : '已刪除'} />
  if (isAdmin && !a.exists) return <StatusMark icon={Hourglass} tone={a.desired === 'present' ? 'warn' : 'muted'} label={a.desired === 'present' ? '待建立' : '不存在'} />
  if (a.locked || a.desired === 'locked') return <StatusMark icon={Lock} tone={isAdmin && a.desired === 'present' ? 'crit' : 'muted'} label="鎖定" />
  return idle(a) ? (
    <StatusMark icon={Moon} tone="muted" label={`閒置（${ACCOUNT_IDLE_DAYS} 天以上沒有登入或活動）`} />
  ) : (
    <StatusMark icon={CircleCheck} tone="ok" label="活躍" />
  )
}

function PrimaryStar({ host, a, editable }: { host: string; a: HostAccount; editable: boolean }) {
  const qc = useQueryClient()
  const m = useMutation({
    mutationFn: (primary: boolean) =>
      api.put(`/api/admin/hosts/${encodeURIComponent(host)}/accounts/${encodeURIComponent(a.username)}/primary`, { primary }),
    onSuccess: (_, primary) => {
      toast.success(primary ? `已將 ${a.username} 設為主要使用者` : `已取消 ${a.username} 的主要使用者`)
      void qc.invalidateQueries({ queryKey: ['host', host] })
      void qc.invalidateQueries({ queryKey: ['hosts'] })
    },
  })
  const icon = <Star className={cn('size-4', a.primary ? 'fill-warn text-warn' : 'text-muted-foreground/50')} />
  if (!editable) return a.primary ? <StatusMark icon={Star} tone="warn" label="主要使用者" className="[&_svg]:fill-warn" /> : null
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-pressed={a.primary}
      aria-label={a.primary ? `取消 ${a.username} 的主要使用者` : `將 ${a.username} 設為主要使用者`}
      title={a.primary ? '主要使用者（按一下取消）' : '設為主要使用者'}
      disabled={m.isPending}
      onClick={() => m.mutate(!a.primary)}
    >
      {icon}
    </Button>
  )
}

type UserRow = { name: string; account: HostAccount | null; load: UserLoad | null }

function UsersSection({ h, isAdmin }: { h: HostDetailT; isAdmin: boolean }) {
  const qc = useQueryClient()
  const refresh = () => void qc.invalidateQueries({ queryKey: ['host', h.name] })
  const load = useQuery({
    queryKey: ['host-users', h.name],
    queryFn: () => api.get<HostLoad>(`/api/metrics/hosts/${encodeURIComponent(h.name)}/users`),
    enabled: h.monitored,
    refetchInterval: 30_000,
  })
  const hours = useQuery({
    queryKey: ['host-gpu-hours', h.name],
    queryFn: () => api.get<HostGpuHours>(`/api/metrics/hosts/${encodeURIComponent(h.name)}/gpu-hours`),
    enabled: h.monitored,
    staleTime: 10 * 60_000,
  })
  const hoursOf = useMemo(() => new Map(hours.data?.users.map((u) => [u.user, u.gpu_hours])), [hours.data])
  const host = load.data
  // members see the accounts that are on the host, not the portal's internal states (待建立、待刪除、未認領)
  const accounts = isAdmin ? h.accounts : h.accounts.filter((a) => a.exists)
  const rows = useMemo<UserRow[]>(() => {
    const byUser = new Map(host?.users.map((u) => [u.user, u]))
    const share = (u: UserLoad | null) => (host && u ? Math.max(userShares(host, u).cpu ?? 0, userShares(host, u).mem ?? 0, u.gpu_count) : 0)
    const withAccount = accounts.map((a) => ({ name: a.username, account: a, load: byUser.get(a.username) ?? null }))
    withAccount.sort(
      (x, y) =>
        Number(y.account.primary) - Number(x.account.primary) ||
        share(y.load) - share(x.load) ||
        (y.account.last_active ?? '').localeCompare(x.account.last_active ?? '') ||
        x.name.localeCompare(y.name),
    )
    const known = new Set(accounts.map((a) => a.username))
    const others = (host?.users ?? []).filter((u) => !known.has(u.user)).map((u) => ({ name: u.user, account: null, load: u }))
    return [...withAccount, ...others]
  }, [accounts, host])
  const assigned = new Set(h.accounts.filter((a) => a.managed && a.desired === 'present' && a.person).map((a) => a.person!.id))
  const canRemove = (a: HostAccount) => !a.reserved && a.desired !== 'absent' && (a.exists || (a.managed && !!a.person))
  const gpus = host?.users.some((u) => u.gpu_count > 0)

  return (
    <Section
      id="users"
      title={`使用者（${accounts.length}）`}
      className={SECTION_CLS}
      info={`目前每個帳號的 CPU、記憶體與 GPU，每 30 秒更新；主要使用者排在最前面。超過主機一半 CPU 或記憶體的列以黃色標示。${ACCOUNT_IDLE_DAYS} 天以上沒有登入或活動為「閒置」。`}
      actions={isAdmin ? <AddUserToHost host={h.name} existing={assigned} onDone={refresh} /> : undefined}
    >
      {load.isError && <ErrorState error={load.error} className="mb-3" />}
      {rows.length === 0 ? (
        <EmptyState title="沒有帳號資料" className="py-6">
          收集資料後會列出主機上的帳號。
        </EmptyState>
      ) : (
        <TableWrap>
          <Table data-testid="host-users">
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">
                  <span className="sr-only">主要使用者</span>
                </TableHead>
                <TableHead>帳號</TableHead>
                <TableHead className="text-right">CPU</TableHead>
                <TableHead className="text-right">記憶體</TableHead>
                {gpus && <TableHead className="text-right">GPU</TableHead>}
                {h.monitored && <TableHead className="hidden text-right md:table-cell">近 30 天 GPU</TableHead>}
                <TableHead className="hidden sm:table-cell">最後登入</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">狀態</span>
                </TableHead>
                {isAdmin && (
                  <TableHead className="w-10">
                    <span className="sr-only">移除</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map(({ name, account: a, load: u }) => {
                const heavy = !!(host && u && isHeavy(host, u))
                const s = host && u ? userShares(host, u) : null
                const who = a?.person && (isAdmin || a.primary) ? a.person.name : null
                return (
                  <TableRow
                    key={name}
                    data-testid={`user-row-${name}`}
                    data-heavy={heavy || undefined}
                    className={cn(heavy && 'bg-warn-soft hover:bg-warn-soft', a && !a.exists && 'text-muted-foreground', !a && 'text-muted-foreground')}
                  >
                    <TableCell>{a ? <PrimaryStar host={h.name} a={a} editable={isAdmin && a.managed} /> : null}</TableCell>
                    <TableCell>
                      <span className="flex min-w-0 flex-col">
                        <span className="font-mono font-medium">{name}</span>
                        {isAdmin && a?.person ? (
                          <Link to={`/admin/people/${a.person.id}`} className="truncate text-xs text-primary hover:underline">
                            {a.person.name || a.person.username}
                          </Link>
                        ) : who ? (
                          <span className="truncate text-xs text-muted-foreground">{who}</span>
                        ) : !a ? (
                          <span className="text-xs">{name === 'system' ? 'UID < 1000 的系統帳號' : name === 'root' ? '系統' : '沒有帳號紀錄'}</span>
                        ) : isAdmin && !a.person ? (
                          <span className="text-xs text-muted-foreground">{a.reserved ? '保留帳號' : '未認領'}</span>
                        ) : null}
                      </span>
                    </TableCell>
                    <TableCell className={cn('num text-right whitespace-nowrap', (s?.cpu ?? 0) > 0.5 && 'font-semibold text-warn-ink')}>
                      {u?.cpu_cores != null ? fmtCores(u.cpu_cores) : '—'}
                    </TableCell>
                    <TableCell className={cn('num text-right whitespace-nowrap', (s?.mem ?? 0) > 0.5 && 'font-semibold text-warn-ink')}>
                      {u?.mem_bytes != null ? fmtBytes(u.mem_bytes, 1) : '—'}
                    </TableCell>
                    {gpus && (
                      <TableCell className="num text-right whitespace-nowrap">
                        {u && u.gpu_count > 0 ? (
                          <>
                            {u.gpu_count} 張<span className="hidden text-muted-foreground lg:inline"> · {fmtBytes(u.gpu_mem_bytes, 0)}</span>
                          </>
                        ) : (
                          '—'
                        )}
                      </TableCell>
                    )}
                    {h.monitored && (
                      <TableCell className="num hidden text-right md:table-cell">{hoursOf.has(name) ? `${fmtNum(hoursOf.get(name), 1)} h` : '—'}</TableCell>
                    )}
                    <TableCell className="hidden text-xs sm:table-cell" title={a ? fmtDateTime(a.last_active) : undefined}>
                      {a ? fmtRelative(a.last_active) : ''}
                    </TableCell>
                    <TableCell>{a && <AccountState a={a} isAdmin={isAdmin} />}</TableCell>
                    {isAdmin && (
                      <TableCell>
                        {a && canRemove(a) && (
                          <RemoveAccountMenu
                            host={h.name}
                            username={a.username}
                            claimed={a.managed && !!a.person}
                            exists={a.exists}
                            desired={a.desired}
                            onDone={refresh}
                          />
                        )}
                      </TableCell>
                    )}
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </TableWrap>
      )}
    </Section>
  )
}

// ---- 磁碟 ----------------------------------------------------------------------------

/** One filesystem as a stacked bar: used | available (df's Use% = used / (used + available)). */
function FsBar({ fs }: { fs: Filesystem }) {
  const usable = fs.used_bytes + fs.avail_bytes
  const pct = usable > 0 ? (fs.used_bytes / usable) * 100 : null
  const text = `${fs.mountpoint}：已用 ${fmtBytes(fs.used_bytes)}，可用 ${fmtBytes(fs.avail_bytes)}（${fmtPct(pct)}）`
  return (
    <li className="flex flex-col gap-1" title={`${text}\n${fs.device}`}>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="min-w-0 truncate font-mono">{fs.mountpoint}</span>
        <span className="num shrink-0 text-muted-foreground">
          <span className="text-foreground">{fmtBytes(fs.used_bytes)}</span> / {fmtBytes(usable)} · {fmtPct(pct)}
        </span>
      </div>
      <div role="img" aria-label={text} className="flex h-2.5 overflow-hidden rounded-full bg-track">
        <span className="h-full" style={{ width: `${pct ?? 0}%`, background: TONE_COLOR[levelTone(pct)] }} />
      </div>
    </li>
  )
}

const DISK_FIRST = 12

function DiskSection({ h }: { h: HostDetailT }) {
  const fsq = useQuery({
    queryKey: ['disk-filesystems'],
    queryFn: () => api.get<FilesystemBoard>('/api/metrics/disk/filesystems'),
    enabled: h.monitored,
    refetchInterval: 300_000,
  })
  const du = useQuery({ queryKey: ['disk'], queryFn: () => api.get<DiskUsage>('/api/metrics/disk'), enabled: h.monitored, refetchInterval: 300_000 })
  const [all, setAll] = useState(false)
  const live = fsq.data?.hosts.find((x) => x.host === h.name)?.filesystems ?? []
  const mounts = h.facts?.mounts ?? []
  const rows = useMemo(() => (du.data?.rows ?? []).filter((r) => r.host === h.name).sort((a, b) => b.bytes - a.bytes), [du.data, h.name])
  const scans = (du.data?.last_scan ?? []).filter((s) => s.host === h.name)
  const disks = h.facts?.disks ?? []
  return (
    <Section id="disk" title="磁碟" className={SECTION_CLS} info="檔案系統是即時的已用／可用空間；各使用者用量是掃描當下的目錄大小（/home 每晚、資料碟每週掃描）。">
      <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="rounded-lg border bg-card p-4">
          <h3 className="mb-3 text-sm font-medium">檔案系統</h3>
          {live.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {live.map((fs) => (
                <FsBar key={fs.mountpoint} fs={fs} />
              ))}
            </ul>
          ) : mounts.length > 0 ? (
            <ul className="flex flex-col gap-3">
              {mounts.map((m) => (
                <FsBar
                  key={m.mountpoint}
                  fs={{ mountpoint: m.mountpoint, device: '', size_bytes: m.size_bytes ?? 0, used_bytes: m.used_bytes ?? 0, avail_bytes: (m.size_bytes ?? 0) - (m.used_bytes ?? 0) }}
                />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">尚無資料。</p>
          )}
          {disks.length > 0 && (
            <details className="mt-4 text-sm">
              <summary className="cursor-pointer text-muted-foreground select-none hover:text-foreground">硬碟（{disks.length}）</summary>
              <ul className="mt-2 grid gap-1 text-xs">
                {disks.map((d) => (
                  <li key={d.name} className="flex justify-between gap-2">
                    <span className="min-w-0 truncate">
                      <span className="font-mono">{d.name}</span> <span className="text-muted-foreground">{d.model}</span>
                    </span>
                    <span className="num shrink-0 text-muted-foreground">
                      {fmtBytes(d.size_bytes)} · {d.rota == null ? '—' : d.rota ? 'HDD' : 'SSD'}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
        <div className="min-w-0">
          <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-medium">各使用者用量</h3>
            {scans.length > 0 && (
              <span className="text-xs text-muted-foreground">
                掃描：{scans.map((s) => `${s.root} ${fmtRelative(s.at)}`).join('、')}
              </span>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">尚無掃描資料。</p>
          ) : (
            <>
              <TableWrap>
                <Table data-testid="host-disk-usage">
                  <TableHeader>
                    <TableRow>
                      <TableHead>擁有者</TableHead>
                      <TableHead>路徑</TableHead>
                      <TableHead className="text-right">用量</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(all ? rows : rows.slice(0, DISK_FIRST)).map((r) => (
                      <TableRow key={r.path}>
                        <TableCell className="font-mono">{r.owner}</TableCell>
                        <TableCell className="max-w-64 truncate font-mono text-xs" title={r.path}>
                          {r.path}
                        </TableCell>
                        <TableCell className="num text-right">{fmtBytes(r.bytes)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableWrap>
              {rows.length > DISK_FIRST && (
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => setAll((v) => !v)}>
                  {all ? `只顯示前 ${DISK_FIRST} 筆` : `顯示全部 ${rows.length} 筆`}
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </Section>
  )
}

// ---- 趨勢 ----------------------------------------------------------------------------

type TrendRange = '24h' | '7d'
const RANGES: { id: TrendRange; label: string }[] = [
  { id: '24h', label: '24 小時' },
  { id: '7d', label: '7 天' },
]
const pct = (v: number) => `${Math.round(v)}%`
const fromMap = (m: SeriesMap, name: (k: string) => string): Series[] =>
  Object.entries(m)
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([k, points]) => ({ name: name(k), points }))

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-lg border bg-card p-3 sm:p-4">
      <h3 className="mb-2 text-sm font-medium">{title}</h3>
      {children}
    </div>
  )
}

function TrendsSection({ h }: { h: HostDetailT }) {
  const [range, setRange] = useState<TrendRange>('24h')
  const q = useQuery({
    queryKey: ['metrics', h.name, range],
    queryFn: () => api.get<HostMetrics>(`/api/metrics/hosts/${encodeURIComponent(h.name)}?range=${range}`),
    enabled: h.monitored,
    refetchInterval: 120_000,
    placeholderData: (prev) => prev,
  })
  const m = q.data
  const charts = useMemo(
    () =>
      m && {
        cpu: [{ name: 'CPU', points: m.cpu_pct }],
        mem: [{ name: '記憶體', points: m.mem_pct }],
        gpu: fromMap(m.gpu_util_pct, (k) => `GPU ${k}`),
        gpuMem: fromMap(m.gpu_mem_pct, (k) => `GPU ${k}`),
        disk: fromMap(m.disk_pct, (k) => k),
        net: [...fromMap(m.net_rx_bps, (k) => `${k} 接收`), ...fromMap(m.net_tx_bps, (k) => `${k} 傳送`)],
      },
    [m],
  )
  return (
    <Section
      id="trends"
      title="趨勢"
      className={SECTION_CLS}
      actions={
        <AnimatedTabs ariaLabel="時間範圍" variant="segment" tabs={RANGES} activeTab={range} onChange={(id) => setRange(id as TrendRange)} />
      }
    >
      {!h.monitored ? (
        <EmptyState title="尚未監控" icon={<Activity className="size-6" />} className="py-6">
          開始監控後，這裡會顯示歷史資料。
        </EmptyState>
      ) : q.isError && !m ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !charts ? (
        <SkeletonRows rows={6} />
      ) : (
        <div className={cn('grid gap-3 lg:grid-cols-2 transition-opacity', q.isFetching && q.isPlaceholderData && 'opacity-60')}>
          <ChartCard title="CPU 使用率">
            <TimeSeriesChart series={charts.cpu} format={pct} yMax={100} ariaLabel="CPU 使用率" />
          </ChartCard>
          <ChartCard title="記憶體使用率">
            <TimeSeriesChart series={charts.mem} format={pct} yMax={100} ariaLabel="記憶體使用率" />
          </ChartCard>
          {charts.gpu.length > 0 && (
            <ChartCard title="GPU 使用率（各卡）">
              <TimeSeriesChart series={charts.gpu} format={pct} yMax={100} ariaLabel="GPU 使用率" />
            </ChartCard>
          )}
          {charts.gpuMem.length > 0 && (
            <ChartCard title="GPU 記憶體（各卡）">
              <TimeSeriesChart series={charts.gpuMem} format={pct} yMax={100} ariaLabel="GPU 記憶體使用率" />
            </ChartCard>
          )}
          <ChartCard title="磁碟使用率">
            <TimeSeriesChart series={charts.disk} format={pct} yMax={100} ariaLabel="磁碟使用率" />
          </ChartCard>
          <ChartCard title="網路流量">
            <TimeSeriesChart series={charts.net} format={(v) => fmtRate(v)} tickFormat={(v) => `${fmtBytesShort(v)}/s`} ariaLabel="網路流量（bytes/s）" />
          </ChartCard>
        </div>
      )}
    </Section>
  )
}

// ---- page ----------------------------------------------------------------------------

/** One host on one scrolling page: 規格與狀態, GPU, 使用者, 磁碟, 趨勢, with a sticky in-page nav. */
export default function HostDetail() {
  const { name = '' } = useParams()
  const a = useAccess()
  const navigate = useNavigate()
  const q = useQuery({
    queryKey: ['host', name],
    queryFn: () => api.get<HostDetailT>(`/api/hosts/${encodeURIComponent(name)}`),
    refetchInterval: 30_000,
  })
  const { hash } = useLocation()
  const loaded = !!q.data
  useEffect(() => {
    // #gpu, #users… links: the sections exist only once the host has loaded (#accounts, #health: older links)
    if (!loaded || !hash) return
    const id = { '#accounts': 'users', '#health': 'spec', '#admin': 'spec', '#metrics': 'trends' }[hash] ?? decodeURIComponent(hash.slice(1))
    document.getElementById(id)?.scrollIntoView()
  }, [loaded, hash])

  if (q.isError && q.error instanceof ApiError && q.error.status === 404) {
    return (
      <EmptyState title={`找不到主機 ${name}`}>
        <Link to="/hosts" className="text-primary hover:underline">
          回主機列表
        </Link>
      </EmptyState>
    )
  }

  return (
    <QueryState query={q} skeleton={<SkeletonRows rows={10} />}>
      {(h) => (
        <>
          <PageHeader
            docTitle={h.name}
            title={
              <span className="inline-flex items-center gap-2">
                <StatusDot state={dotState(h)} className="size-2.5" />
                {h.name}
              </span>
            }
            actions={a.isAdmin && <HostActionsMenu host={h} accounts={h.accounts} onDeleted={() => navigate('/admin/hosts')} />}
          />
          <SectionNav items={SECTIONS} label={`${h.name} 段落`} />
          <SpecSection h={h} isAdmin={a.isAdmin} />
          <GpuSection h={h} />
          <UsersSection h={h} isAdmin={a.isAdmin} />
          <DiskSection h={h} />
          <TrendsSection h={h} />
        </>
      )}
    </QueryState>
  )
}
