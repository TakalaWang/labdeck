import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Play } from 'lucide-react'
import type { ReactNode } from 'react'

import { CopyBlock } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { Link } from '@/lib/router'
import type { JobStatus } from '@/lib/types'
import { cn } from '@/lib/utils'

export type Start = { host: string; agents: number; collect: number; install_status: JobStatus; collect_status: JobStatus }
const active = (status: JobStatus) => status === 'queued' || status === 'running'
const pending = (s: Start) => active(s.install_status) || active(s.collect_status)
export const monitoringComplete = (s: Start) => s.install_status === 'ok' && s.collect_status === 'ok'

export function startLabel(s: Start) {
  if (s.install_status === 'queued') return '等待安裝'
  if (s.install_status === 'running') return '正在安裝監控'
  if (s.install_status !== 'ok') return '監控安裝未完成'
  if (s.collect_status === 'queued') return '等待收集資料'
  if (s.collect_status === 'running') return '正在收集資料'
  return monitoringComplete(s) ? '監控安裝與資料收集完成' : '資料收集未完成'
}

const queryKey = ['monitoring-starts']
export function useMonitoringStarts() {
  const qc = useQueryClient()
  return useQuery({
    queryKey,
    queryFn: async () => {
      const starts = await api.get<Start[]>('/api/admin/monitoring-starts')
      const previous = qc.getQueryData<Start[]>(queryKey)
      if (previous?.some(s => pending(s) && !starts.some(n => n.host === s.host && pending(n)))) {
        for (const key of ['hosts', 'host', 'health', 'assign-hosts']) void qc.invalidateQueries({ queryKey: [key] })
      }
      return starts
    },
    refetchInterval: ({ state }) => state.data?.some(pending) ? 3000 : 30_000,
  })
}

export type StartMonitoring = { jobs: number[] }

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children?: ReactNode }) {
  return (
    <li className="grid grid-cols-[1.75rem_1fr] gap-x-3">
      <span
        className={cn(
          'num flex size-7 items-center justify-center rounded-full border text-sm font-semibold',
          done ? 'border-ok bg-ok-soft text-ok-ink' : 'bg-background text-muted-foreground',
        )}
        aria-hidden="true"
      >
        {done ? <Check className="size-4" /> : n}
      </span>
      <div className="min-w-0 pb-1">
        <p className={cn('pt-0.5 font-medium', done && 'text-muted-foreground')}>
          {title}
          {done && <span className="sr-only">（已完成）</span>}
        </p>
        {children && <div className="mt-2">{children}</div>}
      </div>
    </li>
  )
}

/**
 * Bringing a new host under monitoring, as a checklist: 1. added, 2. bootstrap on the monitoring host (copy the
 * command), 3. 「已完成，開始監控」 queues the agents and collect jobs for this host. From then on it is automatic.
 */
export function MonitoringChecklist({ host, command, className }: { host: string; command: string | undefined; className?: string }) {
  const qc = useQueryClient()
  const starts = useMonitoringStarts()
  const m = useMutation({
    mutationFn: () => api.post<StartMonitoring>(`/api/admin/hosts/${encodeURIComponent(host)}/start-monitoring`),
    onSuccess: ({ jobs }) => {
      qc.setQueryData<Start[]>(queryKey, (list = []) => [
        ...list.filter(s => s.host !== host),
        { host, agents: jobs[0], collect: jobs[1], install_status: 'queued', collect_status: 'queued' },
      ])
      return qc.invalidateQueries({ queryKey })
    },
  })
  const started = starts.data?.find(s => s.host === host)
  return (
    <ol className={cn('grid gap-4', className)} aria-label={`${host} 開始監控的步驟`} data-testid={`monitoring-checklist-${host}`}>
      <Step n={1} done title={`新增主機 ${host}`} />
      <Step n={2} done={!!started} title="在監控主機上執行 bootstrap（建立 bot 帳號）">
        {!started && command && <CopyBlock text={command} label="複製 bootstrap 指令" />}
      </Step>
      <Step n={3} done={!!started && monitoringComplete(started)} title={started ? startLabel(started) : '完成後開始監控'}>
        {started && (
          <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground" role="status">
            {pending(started) && <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />}
            <Link to={`/admin/jobs/${started.agents}`} className="text-primary underline">安裝 #{started.agents}</Link>
            <Link to={`/admin/jobs/${started.collect}`} className="text-primary underline">收集 #{started.collect}</Link>
          </p>
        )}
        {(!started || (!pending(started) && !monitoringComplete(started))) && (
          <Button onClick={() => m.mutate()} disabled={m.isPending || starts.isLoading} data-testid="start-monitoring">
            <Play /> {m.isPending ? '排入中…' : started ? '重新安裝並收集' : '已完成，開始監控'}
          </Button>
        )}
      </Step>
    </ol>
  )
}
