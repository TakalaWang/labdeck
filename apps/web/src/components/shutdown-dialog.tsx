import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, BellRing, CircleUser, Power } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'

import { StatusMark } from '@/components/hint'
import { SkeletonRows } from '@/components/states'
import { StatusDot } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { fmtDateTime } from '@/lib/format'
import type { Shutdown, ShutdownPreview } from '@/lib/types'

const pad = (n: number) => String(n).padStart(2, '0')
/** A datetime-local value (local time, minutes). */
const localValue = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
const inAnHour = () => {
  const d = new Date(Date.now() + 3600_000)
  d.setSeconds(0, 0)
  return localValue(d)
}

/**
 * 排程關機 of the selected hosts (mount it when opening: the time defaults are taken then): when (now + 1 h by default, or now), the hosts and who is on them right now, and
 * who the one unified notice reaches (Discord mention, email, the announcement). The runner shuts them down then.
 */
export function ShutdownDialog({
  hosts,
  open,
  onOpenChange,
  onDone,
}: {
  hosts: string[]
  open: boolean
  onOpenChange: (o: boolean) => void
  onDone?: () => void
}) {
  const id = useId()
  const qc = useQueryClient()
  const [when, setWhen] = useState<'later' | 'now'>('later')
  const [at, setAt] = useState(inAnHour)
  // mounted when opened: "now" is the moment the dialog opened
  const [openedAt] = useState(() => Date.now())
  const [note, setNote] = useState('')
  const preview = useQuery({
    queryKey: ['shutdown-preview', hosts],
    queryFn: () => api.get<ShutdownPreview>(`/api/admin/shutdowns/preview?hosts=${encodeURIComponent(hosts.join(','))}`),
    enabled: open && hosts.length > 0,
  })
  const m = useMutation({
    mutationFn: () => api.post<Shutdown>('/api/admin/shutdowns', { hosts, at: when === 'now' ? 'now' : at, note: note.trim() || null }),
    onSuccess: (s) => {
      toast.success(`已排程關機：${s.hosts.join('、')}，${fmtDateTime(s.at)}；已發布公告並通知相關的人`)
      void qc.invalidateQueries({ queryKey: ['shutdowns'] })
      void qc.invalidateQueries({ queryKey: ['announcements'] })
      void qc.invalidateQueries({ queryKey: ['summary'] })
      onOpenChange(false)
      setNote('')
      setWhen('later')
      onDone?.()
    },
  })
  const past = when === 'later' && (!at || new Date(at).getTime() < openedAt - 60_000)
  const r = preview.data?.recipients
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" data-testid="shutdown-dialog">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Power className="size-4.5 text-destructive" aria-hidden="true" /> 排程關機
          </DialogTitle>
          <DialogDescription>
            時間到時 runner 會先廣播訊息，再對這些主機執行 <code className="font-mono">shutdown -h now</code>。關機後需要到現場開機。
          </DialogDescription>
        </DialogHeader>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">時間</legend>
          <RadioGroup value={when} onValueChange={(v) => setWhen(v as typeof when)} className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div className="flex items-center gap-2">
              <RadioGroupItem id={`${id}-later`} value="later" />
              <Label htmlFor={`${id}-later`} className="font-normal">
                指定時間
              </Label>
              <Input
                type="datetime-local"
                aria-label="關機時間"
                value={at}
                min={localValue(new Date(openedAt))}
                onChange={(e) => {
                  setAt(e.target.value)
                  setWhen('later')
                }}
                className="h-8 w-52"
                data-testid="shutdown-at"
              />
            </div>
            <div className="flex items-center gap-2">
              <RadioGroupItem id={`${id}-now`} value="now" data-testid="shutdown-now" />
              <Label htmlFor={`${id}-now`} className="font-normal">
                現在
              </Label>
            </div>
          </RadioGroup>
          {past && <p className="text-xs text-destructive">時間已經過了，請選之後的時間或「現在」。</p>}
        </fieldset>

        <div className="grid gap-2">
          <p className="text-sm font-medium">
            影響的主機（{hosts.length}）與目前在上面的人
          </p>
          {preview.isPending ? (
            <SkeletonRows rows={2} />
          ) : preview.isError ? (
            <p className="text-sm text-muted-foreground">無法取得目前的使用者；仍會通知在這些主機有帳號的人。</p>
          ) : (
            <ul className="grid max-h-56 gap-2 overflow-y-auto rounded-lg border p-3" data-testid="shutdown-affected">
              {preview.data!.hosts.map((h) => (
                <li key={h.host} className="grid gap-1">
                  <span className="flex items-center gap-2 font-medium">
                    <StatusDot state={h.up === null ? 'unknown' : h.up ? 'up' : 'down'} />
                    {h.host}
                  </span>
                  {h.users.length === 0 ? (
                    <span className="pl-4 text-xs text-muted-foreground">沒有人</span>
                  ) : (
                    <span className="flex flex-wrap gap-1.5 pl-4">
                      {h.users.map((u) => (
                        <span
                          key={u.user}
                          className="inline-flex h-6 items-center gap-1 rounded-md border bg-card px-1.5 text-xs"
                          data-testid={`affected-${h.host}-${u.user}`}
                        >
                          {u.processes ? (
                            <StatusMark icon={Activity} tone="warn" label="正在執行程序" className="[&_svg]:size-3.5" />
                          ) : (
                            <StatusMark icon={CircleUser} tone="muted" label="有帳號" className="[&_svg]:size-3.5" />
                          )}
                          <span className="font-mono">{u.user}</span>
                          {u.person?.name && <span className="text-muted-foreground">{u.person.name}</span>}
                        </span>
                      ))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
          {r && (
            <p className="flex items-start gap-2 text-sm text-muted-foreground" data-testid="shutdown-recipients">
              <BellRing className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                發布一則公告，並通知 <span className="num font-medium text-foreground">{r.people}</span> 人（Discord 提及 {r.discord} 人、Email{' '}
                {r.email} 人）。取消時也會用同樣的方式通知。
              </span>
            </p>
          )}
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-note`}>說明（選填，會寫在公告與通知裡）</Label>
          <Textarea id={`${id}-note`} rows={2} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例如：機房電力檢修，預計 18:00 恢復" />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button variant="destructive" disabled={m.isPending || past || hosts.length === 0} onClick={() => m.mutate()} data-testid="shutdown-confirm">
            <Power /> {m.isPending ? '排程中…' : when === 'now' ? `立即關機 ${hosts.length} 台` : `排程關機 ${hosts.length} 台`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
