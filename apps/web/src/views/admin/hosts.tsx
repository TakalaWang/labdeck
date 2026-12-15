import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarX2, CircleAlert, CircleCheck, CircleDashed, FileUp, Plus, Power, Play, Wrench, X } from 'lucide-react'
import { useId, useMemo, useState } from 'react'
import { Link } from '@/lib/router'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { HealthIndicator } from '@/components/health'
import { IconButton, StatusMark } from '@/components/hint'
import { HostActionsMenu } from '@/components/host-actions'
import { HostForm } from '@/components/host-form'
import { MonitoringChecklist, type Start, monitoringComplete, startLabel, useMonitoringStarts } from '@/components/monitoring-checklist'
import { PageHeader, Section, TableWrap } from '@/components/page'
import { ShutdownDialog } from '@/components/shutdown-dialog'
import { EmptyState, QueryState, SkeletonRows } from '@/components/states'
import { StatusDot } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { useJobToast } from '@/hooks/use-job-toast'
import { api } from '@/lib/api'
import { byZone, dotState } from '@/lib/fleet'
import { fmtDateTime, fmtRelative } from '@/lib/format'
import type { HealthBoard, HealthCheck, Host, HostDetail, HostImportResult, HostInput, JobRef, Shutdown } from '@/lib/types'
import { cn } from '@/lib/utils'

function ImportDialog() {
  const id = useId()
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [csv, setCsv] = useState('')
  const [result, setResult] = useState<HostImportResult | null>(null)
  const m = useMutation({
    mutationFn: (text: string) => api.post<HostImportResult>('/api/admin/hosts/import', { csv: text }),
    onSuccess: (r) => {
      setResult(r)
      if (r.errors.length === 0) {
        toast.success(`已匯入 ${r.added.length} 台主機${r.skipped.length ? `，略過 ${r.skipped.length} 台` : ''}`)
        void qc.invalidateQueries({ queryKey: ['hosts'] })
      }
    },
  })
  const lines = csv.split('\n')

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setResult(null)
      }}
    >
      <DialogTrigger asChild>
        <IconButton label="匯入 CSV" variant="outline">
          <FileUp />
        </IconButton>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>貼上 CSV 匯入主機</DialogTitle>
          <DialogDescription>
            每行一台：<code className="font-mono">name,address,group</code>（group 是區域，標題列可省略）。任何一行有誤就全部不匯入；名稱已存在的主機會略過。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-csv`}>CSV 內容</Label>
          <Textarea
            id={`${id}-csv`}
            rows={8}
            value={csv}
            onChange={(e) => {
              setCsv(e.target.value)
              setResult(null)
            }}
            spellCheck={false}
            className="font-mono text-xs"
            placeholder={'name,address,group\ngpu01,192.0.2.11,R101\npc01,192.0.2.21,R203'}
          />
        </div>
        {result && result.errors.length > 0 && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-crit-soft p-3 text-sm">
            <p className="mb-2 flex items-center gap-1.5 font-medium text-destructive">
              <CircleAlert className="size-4" aria-hidden="true" /> {result.errors.length} 行有誤，沒有匯入任何主機
            </p>
            <ul className="flex max-h-48 flex-col gap-1.5 overflow-y-auto">
              {result.errors.map((e) => (
                <li key={e.line} className="grid grid-cols-[3.5rem_1fr] gap-2">
                  <span className="num text-muted-foreground">第 {e.line} 行</span>
                  <span>
                    <span className="text-destructive">{e.error}</span>
                    {lines[e.line - 1] !== undefined && (
                      <code className="mt-0.5 block truncate font-mono text-xs text-muted-foreground">{lines[e.line - 1]}</code>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {result && result.errors.length === 0 && (
          <div role="status" className="rounded-lg border border-ok/40 bg-ok-soft p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium text-ok-ink">
              <CircleCheck className="size-4" aria-hidden="true" /> 已新增 {result.added.length} 台
              {result.added.length > 0 && `：${result.added.join('、')}`}
            </p>
            {result.skipped.length > 0 && (
              <ul className="mt-2 text-muted-foreground">
                {result.skipped.map((s) => (
                  <li key={s.name}>
                    略過 {s.name}：{s.reason}
                  </li>
                ))}
              </ul>
            )}
            {result.added.length > 0 && <p className="mt-2 text-muted-foreground">每台主機的「開始監控」步驟在列表的 ▶ 按鈕裡。</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            關閉
          </Button>
          <Button disabled={!csv.trim() || m.isPending} onClick={() => m.mutate(csv)}>
            {m.isPending ? '檢查中…' : '匯入'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** The checklist of one host that is not monitored yet (bootstrap command from its detail). */
function StartChecklist({ host }: { host: string }) {
  const q = useQuery({ queryKey: ['host', host], queryFn: () => api.get<HostDetail>(`/api/hosts/${encodeURIComponent(host)}`) })
  return q.data ? <MonitoringChecklist host={host} command={q.data.bootstrap_command} /> : <SkeletonRows rows={3} />
}

/** 新增主機 as steps: the form, then the monitoring checklist for the new host. */
function AddHostDialog() {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const [added, setAdded] = useState<string | null>(null)
  const add = useMutation({
    mutationFn: (input: HostInput) => api.post<Host>('/api/admin/hosts', input),
    onSuccess: (h) => {
      setAdded(h.name)
      void qc.invalidateQueries({ queryKey: ['hosts'] })
      void qc.invalidateQueries({ queryKey: ['health'] })
    },
  })
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o)
        if (!o) setAdded(null)
      }}
    >
      <DialogTrigger asChild>
        <Button data-testid="add-host">
          <Plus /> 新增主機
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl" data-testid="add-host-dialog">
        <DialogHeader>
          <DialogTitle>{added ? `開始監控 ${added}` : '新增主機'}</DialogTitle>
          <DialogDescription className="sr-only">新增主機，然後依步驟開始監控</DialogDescription>
        </DialogHeader>
        {added ? <StartChecklist host={added} /> : <HostForm submitLabel="新增" onSubmit={(input) => add.mutateAsync(input)} />}
        {added && (
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>
              關閉
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

/** Monitoring at a glance: 監控中 / 修復 (re-run the agents) / ▶ 開始監控 (the checklist). */
function MonitoringCell({ h, checks, start }: { start?: Start; h: Host; checks: HealthCheck[] | undefined }) {
  const jobToast = useJobToast()
  const [open, setOpen] = useState(false)
  const repair = useMutation({
    mutationFn: () => api.post<JobRef>(`/api/admin/hosts/${encodeURIComponent(h.name)}/agents`),
    onSuccess: (r) => jobToast(`修復 ${h.name} 的監控`, r.job_id),
  })
  if (!h.monitored || (start && !monitoringComplete(start))) {
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <Button size="xs" variant="outline" data-testid={`start-${h.name}`}>
            <Play /> {start ? startLabel(start) : '開始監控'}
          </Button>
        </DialogTrigger>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>開始監控 {h.name}</DialogTitle>
            <DialogDescription className="sr-only">依步驟 bootstrap 後開始監控</DialogDescription>
          </DialogHeader>
          <StartChecklist host={h.name} />
        </DialogContent>
      </Dialog>
    )
  }
  const broken = checks?.find((c) => c.key === 'monitoring' && c.status === 'bad')
  if (broken) {
    return (
      <Button
        size="xs"
        variant="outline"
        className="border-warn/50 text-warn-ink"
        title={broken.detail}
        disabled={repair.isPending}
        onClick={() => repair.mutate()}
        data-testid={`repair-${h.name}`}
      >
        <Wrench /> 修復
      </Button>
    )
  }
  return <StatusMark icon={CircleCheck} tone="ok" label="監控中" testId={`monitored-${h.name}`} />
}

const STATUS_LABEL: Record<Shutdown['status'], string> = {
  scheduled: '已排程',
  running: '關機中',
  done: '已關機',
  failed: '失敗',
  cancelled: '已取消',
}

/** Pending and recent scheduled shutdowns, each cancellable while it waits (the cancellation is announced the same way). */
function Shutdowns() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['shutdowns'], queryFn: () => api.get<Shutdown[]>('/api/admin/shutdowns'), refetchInterval: 30_000 })
  const cancel = useMutation({
    mutationFn: (id: number) => api.post<Shutdown>(`/api/admin/shutdowns/${id}/cancel`),
    onSuccess: (s) => {
      toast.success(`已取消 ${s.hosts.join('、')} 的排程關機，並通知相關的人`)
      void qc.invalidateQueries({ queryKey: ['shutdowns'] })
      void qc.invalidateQueries({ queryKey: ['announcements'] })
    },
  })
  const rows = q.data ?? []
  if (rows.length === 0) return null
  return (
    <Section title="排程關機" className="mb-8" info="時間到時 runner 會逐台廣播訊息並關機；關機後需要到現場開機。取消會再發一次通知。">
      <ul className="grid gap-2" data-testid="shutdown-list">
        {rows.map((s) => {
          const pending = s.status === 'scheduled'
          return (
            <li
              key={s.id}
              data-testid={`shutdown-${s.id}`}
              data-status={s.status}
              className={cn(
                'flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border bg-card px-4 py-2.5',
                pending && 'border-destructive/30',
                s.status === 'cancelled' && 'text-muted-foreground',
              )}
            >
              <Power className={cn('size-4 shrink-0', pending ? 'text-destructive' : 'text-muted-foreground')} aria-hidden="true" />
              <span className={cn('num font-medium', s.status === 'cancelled' && 'line-through')}>{fmtDateTime(s.at)}</span>
              <span className="order-last w-full min-w-0 truncate sm:order-none sm:w-auto sm:flex-1">{s.hosts.join('、')}</span>
              <span className="ml-auto text-xs text-muted-foreground sm:ml-0">
                {STATUS_LABEL[s.status]} · {s.created_by}
              </span>
              <Link to={`/admin/jobs/${s.job_id}`} className="text-xs text-primary hover:underline">
                #{s.job_id}
              </Link>
              {pending && (
                <ConfirmDialog
                  trigger={
                    <IconButton label={`取消 ${s.hosts.join('、')} 的排程關機`} tooltip="取消排程關機" className="text-destructive hover:text-destructive" data-testid={`cancel-shutdown-${s.id}`}>
                      <CalendarX2 />
                    </IconButton>
                  }
                  title="取消排程關機？"
                  description={`${s.hosts.join('、')} 不會在 ${fmtDateTime(s.at)} 關機；會發布取消的通知給同一批人。`}
                  confirmLabel="取消關機"
                  destructive={false}
                  onConfirm={() => cancel.mutateAsync(s.id)}
                />
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

/** 主機管理: hosts by zone with their health and monitoring; select hosts (or a zone) to schedule a shutdown. */
export default function AdminHosts() {
  const starts = useMonitoringStarts()
  const q = useQuery({ queryKey: ['hosts'], queryFn: () => api.get<Host[]>('/api/hosts'), refetchInterval: 30_000 })
  const health = useQuery({ queryKey: ['health'], queryFn: () => api.get<HealthBoard>('/api/admin/health'), refetchInterval: 60_000 })
  const checksOf = useMemo(() => new Map((health.data?.hosts ?? []).map((h) => [h.host, h.checks])), [health.data])
  const [sel, setSel] = useState<Set<string>>(() => new Set())
  const [dialog, setDialog] = useState(false)
  const toggle = (names: string[], on: boolean) =>
    setSel((s) => {
      const n = new Set(s)
      for (const x of names) {
        if (on) n.add(x)
        else n.delete(x)
      }
      return n
    })
  const zones = useMemo(() => byZone((q.data ?? []).map((h) => ({ zone: h.group, h }))), [q.data])
  const picked = (q.data ?? []).filter((h) => sel.has(h.name)).map((h) => h.name)
  const attention = (q.data ?? []).filter((h) => (checksOf.get(h.name) ?? []).some((c) => c.status === 'bad' || c.status === 'warn')).length

  return (
    <>
      <PageHeader
        title="主機管理"
        info="監控是自動的：每晚收集資料並更新監控程式；監控壞掉的主機會出現「修復」。立即更新、重新安裝監控、編輯與刪除在每台主機的 ⋯ 裡。勾選主機（或整個區域）可以排程關機。"
        actions={
          <>
            <ImportDialog />
            <AddHostDialog />
          </>
        }
      />
      <Shutdowns />
      {picked.length > 0 && (
        <div
          role="region"
          aria-label="已選取的主機"
          className="sticky top-14 z-20 mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-background/95 px-4 py-2 shadow-sm backdrop-blur"
          data-testid="selection-bar"
        >
          <span className="text-sm">
            已選 <span className="num font-semibold">{picked.length}</span> 台
          </span>
          <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{picked.join('、')}</span>
          <Button variant="destructive" onClick={() => setDialog(true)} data-testid="schedule-shutdown">
            <Power /> 排程關機
          </Button>
          <IconButton label="清除選取" onClick={() => setSel(new Set())}>
            <X />
          </IconButton>
        </div>
      )}
      {dialog && <ShutdownDialog hosts={picked} open={dialog} onOpenChange={setDialog} onDone={() => setSel(new Set())} />}
      <QueryState query={q} skeleton={<SkeletonRows rows={8} />}>
        {(hosts) =>
          hosts.length === 0 ? (
            <EmptyState title="尚未新增主機" icon={<CircleDashed className="size-6" />}>
              按「新增主機」加入第一台，或用匯入 CSV 一次加入多台。
            </EmptyState>
          ) : (
            <div className="flex flex-col gap-6">
              {attention > 0 && (
                <p className="-mt-1 text-sm text-muted-foreground" data-testid="attention-count">
                  <span className="num font-medium text-warn-ink">{attention}</span> 台需要注意（滑鼠移到健康圖示上看細節）
                </p>
              )}
              {zones.map(([zone, rows]) => {
                const names = rows.map((r) => r.h.name)
                const n = names.filter((x) => sel.has(x)).length
                return (
                  <section key={zone} aria-labelledby={`azone-${zone}`} data-testid={`admin-zone-${zone}`}>
                    <div className="mb-2 flex items-center gap-3 px-1">
                      <Checkbox
                        aria-label={`選取 ${zone} 全部 ${names.length} 台`}
                        checked={n === 0 ? false : n === names.length ? true : 'indeterminate'}
                        onCheckedChange={(c) => toggle(names, c === true)}
                        data-testid={`select-zone-${zone}`}
                      />
                      <h2 id={`azone-${zone}`} className="text-base font-semibold">
                        {zone}
                      </h2>
                      <span className="num text-xs text-muted-foreground">{rows.length} 台</span>
                    </div>
                    <TableWrap>
                      <Table className="table-fixed">
                        <TableHeader>
                          <TableRow className="hover:bg-transparent">
                            <TableHead className="w-10">
                              <span className="sr-only">選取</span>
                            </TableHead>
                            <TableHead className="sm:w-44">主機</TableHead>
                            <TableHead className="hidden w-36 md:table-cell">位址</TableHead>
                            <TableHead className="w-16">健康</TableHead>
                            <TableHead className="w-24 sm:w-28">監控</TableHead>
                            <TableHead className="hidden w-28 lg:table-cell">資料時間</TableHead>
                            <TableHead className="hidden sm:table-cell">GPU</TableHead>
                            <TableHead className="w-12">
                              <span className="sr-only">動作</span>
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {rows.map(({ h }) => {
                            const checks = checksOf.get(h.name)
                            return (
                              <TableRow key={h.name} data-testid={`host-row-${h.name}`} data-state={sel.has(h.name) ? 'selected' : undefined}>
                                <TableCell className="w-10">
                                  <Checkbox
                                    aria-label={`選取 ${h.name}`}
                                    checked={sel.has(h.name)}
                                    onCheckedChange={(c) => toggle([h.name], c === true)}
                                    data-testid={`select-${h.name}`}
                                  />
                                </TableCell>
                                <TableCell className="truncate sm:w-44">
                                  <span className="flex min-w-0 items-center gap-2">
                                    <StatusDot state={dotState(h)} />
                                    <Link to={`/hosts/${encodeURIComponent(h.name)}`} className="font-medium hover:underline">
                                      {h.name}
                                    </Link>
                                  </span>
                                </TableCell>
                                <TableCell className="hidden w-36 truncate font-mono text-xs text-muted-foreground md:table-cell">{h.address}</TableCell>
                                <TableCell className="w-14">
                                  {checks ? <HealthIndicator host={h.name} checks={checks} /> : <span className="text-xs text-muted-foreground">—</span>}
                                </TableCell>
                                <TableCell>
                                  <MonitoringCell h={h} checks={checks} start={starts.data?.find(s => s.host === h.name)} />
                                </TableCell>
                                <TableCell className="hidden w-28 text-xs text-muted-foreground lg:table-cell" title={fmtDateTime(h.facts_at)}>
                                  {h.facts_at ? fmtRelative(h.facts_at) : '尚未收集'}
                                </TableCell>
                                <TableCell className="hidden truncate text-xs sm:table-cell">{h.gpu_summary || <span className="text-muted-foreground">—</span>}</TableCell>
                                <TableCell className="w-12 text-right">
                                  <HostActionsMenu host={h} />
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </TableWrap>
                  </section>
                )
              })}
            </div>
          )
        }
      </QueryState>
    </>
  )
}
