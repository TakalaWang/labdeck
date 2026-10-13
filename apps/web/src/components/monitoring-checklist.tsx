import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Play } from 'lucide-react'
import type { ReactNode } from 'react'

import { CopyBlock } from '@/components/copy-button'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { Link } from '@/lib/router'
import { cn } from '@/lib/utils'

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
  const m = useMutation({
    mutationFn: () => api.post<StartMonitoring>(`/api/admin/hosts/${encodeURIComponent(host)}/start-monitoring`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['hosts'] })
      void qc.invalidateQueries({ queryKey: ['host', host] })
      void qc.invalidateQueries({ queryKey: ['health'] })
    },
  })
  const started = m.data?.jobs
  return (
    <ol className={cn('grid gap-4', className)} aria-label={`${host} 開始監控的步驟`} data-testid={`monitoring-checklist-${host}`}>
      <Step n={1} done title={`新增主機 ${host}`} />
      <Step n={2} done={!!started} title="在監控主機上執行 bootstrap（建立 bot 帳號）">
        {!started && command && <CopyBlock text={command} label="複製 bootstrap 指令" />}
      </Step>
      <Step n={3} done={!!started} title={started ? '已開始監控' : '完成後開始監控'}>
        {started ? (
          <p className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
            正在安裝監控並收集資料：
            {started.map((id) => (
              <Link key={id} to={`/admin/jobs/${id}`} className="font-medium text-primary hover:underline">
                #{id}
              </Link>
            ))}
            。之後每晚自動更新。
          </p>
        ) : (
          <Button onClick={() => m.mutate()} disabled={m.isPending} data-testid="start-monitoring">
            <Play /> {m.isPending ? '排入中…' : '已完成，開始監控'}
          </Button>
        )}
      </Step>
    </ol>
  )
}
