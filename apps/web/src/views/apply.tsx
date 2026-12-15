import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CircleCheck, Hourglass, LifeBuoy, Link2, Megaphone, Pencil, Undo2 } from 'lucide-react'
import { useId, useRef, useState, type FormEvent } from 'react'
import { Link } from '@/lib/router'
import { toast } from 'sonner'

import { IconButton, StatusMark } from '@/components/hint'
import { NeedsFields, draftOf, emptyNeeds, needsOf, needsText, type NeedsDraft } from '@/components/needs-fields'
import { Facts, PageHeader, Section } from '@/components/page'
import { QueryState, SkeletonRows } from '@/components/states'
import { Pill } from '@/components/status'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { api, getSession } from '@/lib/api'
import { fmtDate, fmtDateTime } from '@/lib/format'
import { USERNAME_RE, requestStatus } from '@/lib/labels'
import { useAccess } from '@/lib/session'
import type { AccountRequest, HostRequestPage, Needs, RegisterInput, RegisterPage } from '@/lib/types'

/** 登記: 姓名, 希望的帳號名稱 and needs. New (POST) or an edit of the pending one (PUT). */
function RegisterForm({ current, from, onDone }: { current: AccountRequest | null; from?: AccountRequest; onDone: () => void }) {
  const id = useId()
  const qc = useQueryClient()
  // editing the pending one, or a new registration prefilled from the last (sent back) one
  const base = current ?? from ?? null
  const [name, setName] = useState(base?.name ?? '')
  const [username, setUsername] = useState(base?.username ?? '')
  const [needs, setNeeds] = useState<NeedsDraft>(() => {
    if (!base) return emptyNeeds
    const d = draftOf(base)
    return !current && base.until && base.until < new Date().toISOString().slice(0, 10) ? { ...d, until: '' } : d // a past date can't be resent
  })
  const editing = current !== null
  const m = useMutation({
    mutationFn: (body: RegisterInput) => (editing ? api.put<AccountRequest>('/api/register', body) : api.post<AccountRequest>('/api/register', body)),
    onSuccess: () => {
      toast.success(editing ? '已更新申請內容' : '已送出申請。助教指派後會通知你，也可以隨時回到這裡查看')
      void qc.invalidateQueries({ queryKey: ['register'] })
      onDone()
    },
  })
  const badName = username !== '' && !USERNAME_RE.test(username)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    m.mutate({ name: name.trim(), username, ...needsOf(needs) })
  }
  return (
    <form onSubmit={submit} className="grid max-w-3xl gap-5" aria-label="帳號申請表單" data-testid="register-form">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-n`}>姓名</Label>
          <Input id={`${id}-n`} required maxLength={100} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="grid content-start gap-1.5">
          <Label htmlFor={`${id}-u`}>希望的帳號名稱</Label>
          <Input
            id={`${id}-u`}
            required
            maxLength={32}
            autoComplete="off"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value.toLowerCase().trim())}
            className="font-mono"
            aria-invalid={badName}
            aria-describedby={`${id}-u-hint`}
          />
          <p id={`${id}-u-hint`} className={badName ? 'text-xs text-destructive' : 'text-xs text-muted-foreground'}>
            小寫英文開頭，只含小寫英數字、_、-，最多 32 字。這會是你在所有主機上的 Linux 帳號，助教可能依實際情況調整。
          </p>
        </div>
      </div>
      <NeedsFields value={needs} onChange={setNeeds} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={m.isPending || badName}>
          {m.isPending ? '送出中…' : editing ? '儲存修改' : '送出'}
        </Button>
        {editing && (
          <Button type="button" variant="ghost" onClick={onDone}>
            取消
          </Button>
        )}
      </div>
    </form>
  )
}

/** After submitting: what was sent, editable until a TA assigns it; the guide and announcements stay readable. */
function Waiting({ r, onEdit }: { r: AccountRequest; onEdit: () => void }) {
  return (
    <div className="grid max-w-3xl gap-6" data-testid="registration-waiting">
      <div className="flex items-start gap-3 rounded-xl border bg-card p-4 sm:p-5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-foreground">
          <Hourglass className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">已收到，等待助教指派</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            助教指派後會通知你；臨時密碼會顯示在「我的帳號」。等待期間可以先讀說明中心。
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button asChild size="sm">
              <Link to="/help">
                <LifeBuoy /> 說明中心
              </Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/announcements">
                <Megaphone /> 公告
              </Link>
            </Button>
          </div>
        </div>
      </div>
      <Section
        title="申請內容"
        actions={
          <IconButton label="修改申請" tooltip="修改（指派前都可以改）" variant="outline" onClick={onEdit} data-testid="edit-registration">
            <Pencil />
          </IconButton>
        }
      >
        <div className="rounded-lg border bg-card p-4">
          <Facts
            items={[
              ['姓名', r.name ?? '—'],
              ['希望的帳號名稱', <span key="u" className="font-mono">{r.username}</span>],
              ['需求', needsText(r)],
              ['預計使用到', fmtDate(r.until)],
              ['用途', <span key="p" className="whitespace-pre-wrap">{r.purpose}</span>],
              ['送出時間', fmtDateTime(r.created_at)],
              ...(r.updated_at !== r.created_at ? ([['最後修改', fmtDateTime(r.updated_at)]] as [string, string][]) : []),
            ]}
          />
        </div>
      </Section>
    </div>
  )
}

/** The state of one request as an icon (待指派／已指派／已連結／已退回), the words in its tooltip. */
function RequestState({ r }: { r: AccountRequest }) {
  const s = requestStatus(r)
  if (r.status === 'pending') return <StatusMark icon={Hourglass} tone="warn" label={s.label} testId={`request-state-${r.id}`} />
  if (r.status === 'rejected') return <StatusMark icon={Undo2} tone="crit" label={s.label} testId={`request-state-${r.id}`} />
  return <StatusMark icon={r.hosts.length ? CircleCheck : Link2} tone="ok" label={s.label} testId={`request-state-${r.id}`} />
}

/** A member asking for (more) hosts: needs only, one pending at a time; an admin picks the hosts on 待指派. */
function latestStates(r: AccountRequest) {
  // Retries append another job for the same host.
  return [...new Map(r.jobs.map(j => [j.host, j.status])).values()]
}

function assignmentPending(r: AccountRequest) {
  return latestStates(r).some(status => ['queued', 'confirmed', 'running', 'awaiting'].includes(status))
}

function requestProgress(r: AccountRequest) {
  if (assignmentPending(r)) return '帳號建立中'
  if (latestStates(r).some(status => status !== 'ok')) return '開通未完成，請聯絡助教'
  return r.jobs.length ? '已開通' : requestStatus(r).label
}

function MemberApply() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['me', 'host-requests'],
    queryFn: () => api.get<HostRequestPage>('/api/me/host-requests'),
    refetchInterval: ({ state }) => state.data?.requests.some(r => r.status === 'pending' || assignmentPending(r)) ? 5000 : false,
  })
  const form = useRef<HTMLFormElement>(null)
  const [retry, setRetry] = useState<AccountRequest | null>(null)
  const [needs, setNeeds] = useState<NeedsDraft>(emptyNeeds)
  const m = useMutation({
    mutationFn: (body: Needs) => api.post<AccountRequest>('/api/me/host-requests', body),
    onSuccess: () => {
      toast.success('已送出申請。助教指派後會通知你，也可以隨時回到這裡查看')
      setRetry(null)
      setNeeds(emptyNeeds)
      void qc.invalidateQueries({ queryKey: ['me', 'host-requests'] })
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    m.mutate(needsOf(needs))
  }
  return (
    <QueryState query={q} skeleton={<SkeletonRows rows={4} />}>
      {(d) => (
        <div className="grid gap-8">
          {d.requests.filter(r => r.kind === 'account').map(r => (
            <section key={r.id} className="grid max-w-3xl gap-2 rounded-xl border bg-card p-4" aria-label="首次帳號申請" aria-live="polite">
              <h2 className="font-semibold">首次帳號申請 · {requestProgress(r)}</h2>
              <p className="text-sm">{fmtDate(r.created_at)} · {needsText(r)} · {r.purpose}</p>
              {r.hosts.length > 0 && <p className="text-sm">指派主機：{r.hosts.join('、')}</p>}
              <Button asChild className="w-fit" size="sm"><Link to="/me">前往我的帳號</Link></Button>
            </section>
          ))}
          {d.can_request ? (
            <form ref={form} onSubmit={submit} className="grid max-w-3xl scroll-mt-20 gap-4 rounded-xl border bg-card p-4 sm:p-5" aria-label="申請使用主機" data-testid="host-request-form">
              <h2 className="font-semibold">{retry ? '修改後重送' : '申請更多主機'}</h2>
              {retry && <p className="text-sm text-destructive">退回原因：{retry.reject_reason || '未填寫'}</p>}
              <NeedsFields value={needs} onChange={setNeeds} />
              <div>
                <Button type="submit" disabled={m.isPending}>
                  {m.isPending ? '送出中…' : '送出申請'}
                </Button>
              </div>
            </form>
          ) : (
            <p data-testid="host-request-pending" className="flex max-w-3xl items-center gap-2 rounded-lg border bg-accent/40 px-4 py-3 text-sm">
              <Hourglass className="size-4 shrink-0 text-primary" aria-hidden="true" />
              你的申請正在等待助教指派，指派後會通知你。
            </p>
          )}
          {d.requests.some(r => r.kind === 'hosts') && (
            <Section title="加派紀錄" className="mt-0">
              <ul className="grid max-w-3xl gap-2" data-testid="my-requests">
                {d.requests.filter(r => r.kind === 'hosts').map((r) => (
                  <li key={r.id} className="flex items-start gap-3 rounded-lg border bg-card px-4 py-3">
                    <span className="mt-0.5">
                      <RequestState r={r} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="font-medium">
                          {needsText(r)}
                          {r.until && <span className="font-normal text-muted-foreground"> · 到 {fmtDate(r.until)}</span>}
                        </span>
                        <span className="text-xs text-muted-foreground" title={fmtDateTime(r.created_at)}>
                          {fmtDate(r.created_at)}
                        </span>
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{r.purpose}</p>
                      {r.hosts.length > 0 && (
                        <p className="mt-1.5 flex flex-wrap gap-1">
                          {r.hosts.map((h) => (
                            <Link key={h} to={`/hosts/${encodeURIComponent(h)}`}>
                              <Pill tone="muted" className="hover:border-border">
                                {h}
                              </Pill>
                            </Link>
                          ))}
                        </p>
                      )}
                      {r.reject_reason && <p className="mt-1.5 text-sm text-destructive">退回原因：{r.reject_reason}</p>}
                      <p className="mt-1 text-sm">{requestProgress(r)}</p>
                      {d.can_request && r.status === 'rejected' && (
                        <Button className="mt-2" size="sm" variant="outline" onClick={() => {
                          const draft = draftOf(r)
                          if (draft.until < fmtDate(new Date().toISOString())) draft.until = ''
                          setNeeds(draft)
                          setRetry(r)
                          form.current?.scrollIntoView({ block: 'start' })
                          form.current?.querySelector('textarea')?.focus({ preventScroll: true })
                        }}>修改後重送</Button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </div>
      )}
    </QueryState>
  )
}

/** An SSO identity without a lab account: register (姓名, 希望的帳號名稱, needs), then wait, or fix a sent-back one. */
function RegisterFlow() {
  const [editing, setEditing] = useState(false)
  const q = useQuery({
    queryKey: ['register'], queryFn: () => api.get<RegisterPage>('/api/register'),
    refetchInterval: ({ state }) => state.data?.registration?.status === 'pending' ? 5000 : false,
  })
  useQuery({
    queryKey: ['session'], queryFn: getSession,
    enabled: q.data?.registration?.status === 'approved', staleTime: 0, refetchInterval: 5000,
  })
  return (
    <QueryState query={q} skeleton={<SkeletonRows rows={6} />}>
      {(d) => {
        const r = d.registration
        if (r?.status === 'pending') {
          return editing ? <RegisterForm current={r} onDone={() => setEditing(false)} /> : <Waiting r={r} onEdit={() => setEditing(true)} />
        }
        if (r?.status === 'approved') return <p>已指派，正在更新帳號資訊…</p>
        if (!d.can_register) return <p className="text-sm text-muted-foreground">目前無法申請，請聯絡助教。</p>
        return (
          <div className="grid gap-4">
            {r?.status === 'rejected' && (
              <p className="flex max-w-3xl items-start gap-2 rounded-lg border border-destructive/30 bg-crit-soft px-4 py-3 text-sm" data-testid="registration-rejected">
                <Undo2 className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
                <span>
                  你的申請已被退回（{fmtDate(r.decided_at)}）{r.reject_reason ? `：${r.reject_reason}` : ''}。可修改後重新送出：下方已填入上次的內容。
                </span>
              </p>
            )}
            <RegisterForm current={null} from={r?.status === 'rejected' ? r : undefined} onDone={() => setEditing(false)} />
          </div>
        )
      }}
    </QueryState>
  )
}

/** 申請: members ask for hosts (and see their requests); an SSO identity without an account registers here. */
export default function ApplyPage() {
  const a = useAccess()
  const member = a.isMember
  return (
    <>
      <PageHeader
        title="申請"
        info={
          member
            ? '填寫需求，助教會依需求與各主機目前的負載挑選主機並開通；帳號名稱與 SSH 金鑰沿用現有的。'
            : `以 ${a.oauthName} 身分申請實驗室帳號：填寫需求即可，不需要選主機，助教會建立帳號並指派主機。`
        }
      />
      {member ? (
        <MemberApply />
      ) : a.user ? (
        <p className="max-w-3xl rounded-lg border bg-muted/40 px-4 py-3 text-sm">你的實驗室帳號目前已停用或到期，如需恢復請聯絡助教。</p>
      ) : (
        <RegisterFlow />
      )}
    </>
  )
}
