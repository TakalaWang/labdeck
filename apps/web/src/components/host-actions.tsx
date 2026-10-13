import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Activity, DatabaseZap, Ellipsis, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { IconButton } from '@/components/hint'
import { HostForm } from '@/components/host-form'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useJobToast } from '@/hooks/use-job-toast'
import { api } from '@/lib/api'
import type { Host, HostAccount, HostInput, JobRef } from '@/lib/types'

/** Same rule as the backend: every managed account revoked (desired locked) and locked or gone on the host, or deleted. */
export function deleteBlockers(accounts: HostAccount[]): string[] {
  return accounts
    .filter((a) => a.managed && !(a.desired === 'locked' && (!a.exists || a.locked)) && !(a.desired === 'absent' && !a.exists))
    .map((a) => a.username)
}

/**
 * A host's admin actions behind ⋯: 立即更新資料 (collect), 重新安裝監控 (agents), 編輯, 刪除. Monitoring is automatic
 * otherwise (nightly collect, nightly agent updates), so these are the manual overrides.
 */
export function HostActionsMenu({
  host,
  accounts,
  onDeleted,
}: {
  host: Host
  /** known on the host page: 刪除 is disabled while managed accounts are still active there */
  accounts?: HostAccount[]
  onDeleted?: () => void
}) {
  const qc = useQueryClient()
  const jobToast = useJobToast()
  const [dialog, setDialog] = useState<'edit' | 'delete' | null>(null)
  const name = host.name
  const path = `/api/admin/hosts/${encodeURIComponent(name)}`
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['host', name] })
    void qc.invalidateQueries({ queryKey: ['hosts'] })
  }
  const collect = useMutation({ mutationFn: () => api.post<JobRef>(`${path}/collect`), onSuccess: (r) => jobToast(`${name} 更新資料`, r.job_id) })
  const agents = useMutation({ mutationFn: () => api.post<JobRef>(`${path}/agents`), onSuccess: (r) => jobToast(`${name} 重新安裝監控`, r.job_id) })
  const save = useMutation({
    mutationFn: (input: HostInput) => api.put(path, input),
    onSuccess: () => {
      toast.success(`已儲存 ${name}`)
      setDialog(null)
      refresh()
    },
  })
  const del = useMutation({
    mutationFn: () => api.del(path, { confirm: name }),
    onSuccess: () => {
      toast.success(`已刪除主機 ${name}`)
      void qc.invalidateQueries({ queryKey: ['hosts'] })
      void qc.invalidateQueries({ queryKey: ['health'] })
      onDeleted?.()
    },
  })
  const blockers = accounts ? deleteBlockers(accounts) : []
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <IconButton label={`${name} 的更多動作`} tooltip="更多動作" data-testid={`host-menu-${name}`}>
            <Ellipsis />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuItem onSelect={() => collect.mutate()} disabled={collect.isPending}>
            <DatabaseZap /> 立即更新資料
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => agents.mutate()} disabled={agents.isPending}>
            <Activity /> 重新安裝監控
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog('edit')}>
            <Pencil /> 編輯…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={blockers.length > 0} onSelect={() => setDialog('delete')} className="items-start">
            <Trash2 className="mt-0.5" />
            <span className="grid">
              <span>刪除…</span>
              {blockers.length > 0 && <span className="text-xs text-muted-foreground">先停用 {blockers.join('、')} 才能刪除</span>}
            </span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === 'edit'} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>編輯 {name}</DialogTitle>
            <DialogDescription className="sr-only">主機的位址、區域、位置與備註</DialogDescription>
          </DialogHeader>
          <HostForm host={host} submitLabel="儲存" onSubmit={(input) => save.mutateAsync(input)} />
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`刪除主機 ${name}？`}
        description="只刪除 portal 內的紀錄（登入紀錄與稽核保留），主機會從清冊與監控移除，不會動到主機本身。"
        expected={name}
        confirmLabel="刪除"
        onConfirm={() => del.mutateAsync()}
      />
    </>
  )
}
