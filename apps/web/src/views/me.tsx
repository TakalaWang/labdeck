import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Ban, CircleCheck, CircleX, Hourglass, KeyRound, Lock, ShieldAlert, ShieldCheck, Trash2, TriangleAlert } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { Link } from '@/lib/router'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { CopyBlock, CopyButton } from '@/components/copy-button'
import { IconButton, StatusMark } from '@/components/hint'
import { NotifySettingsSection } from '@/components/notify-settings'
import { PageHeader, Section, TableWrap } from '@/components/page'
import { EmptyState, QueryState, SkeletonRows } from '@/components/states'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Textarea } from '@/components/ui/textarea'
import { api } from '@/lib/api'
import { daysUntil, fmtDate, fmtDateTime, fmtRelative } from '@/lib/format'
import type { Me as MeT, MyAccount, SshKey } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * The temp password: shown (also after a reload) until its owner presses 「我已記下」, which deletes it for good.
 * The API only returns it once a job creating the account succeeded.
 */
function TempPassword({ value }: { value: string }) {
  const qc = useQueryClient()
  const ack = useMutation({
    mutationFn: () => api.post<Record<string, never>>('/api/me/temp-password/ack'),
    onSuccess: () => {
      toast.success('臨時密碼已從系統刪除')
      void qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
  return (
    <section aria-labelledby="temp-pw-title" className="mb-6 rounded-xl border-2 border-warn bg-warn-soft p-4 sm:p-5" data-testid="temp-password-box">
      <h2 id="temp-pw-title" className="flex items-center gap-2 font-semibold text-warn-ink">
        <ShieldAlert className="size-4.5" aria-hidden="true" /> 帳號已開通：請記下臨時密碼
      </h2>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <code
          data-testid="temp-password"
          className="rounded-md border bg-background px-3 py-1.5 font-mono text-base tracking-wider select-all"
        >
          {value}
        </code>
        <CopyButton text={value} label="複製臨時密碼" />
      </div>
      <p className="mt-3 max-w-prose text-sm text-foreground/90">
        此臨時密碼適用於所有新建的主機帳號；改密碼後各主機各自獨立。
        <strong>第一次請用終端機 ssh 互動登入並改密碼（見下方「連線」）；改好之前 VS Code Remote-SSH、scp 等非互動連線會失敗。</strong>
      </p>
      <p className="mt-1 max-w-prose text-sm text-foreground/90">按「我已記下」後系統會刪除這個密碼，之後無法再查看。</p>
      <Button size="sm" variant="outline" className="mt-3" disabled={ack.isPending} onClick={() => ack.mutate()}>
        {ack.isPending ? '處理中…' : '我已記下'}
      </Button>
    </section>
  )
}

/** Accounts being created (no password to show yet), or their jobs failed. */
function SetupNotice({ state }: { state: 'pending' | 'failed' }) {
  return state === 'pending' ? (
    <div role="status" data-testid="account-setup" data-state="pending" className="mb-6 flex items-start gap-2 rounded-lg border bg-accent/40 px-4 py-3 text-sm">
      <Hourglass className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
      <span>帳號建立中，完成後會在這裡顯示臨時密碼。通常幾分鐘內完成，請稍後重新整理。</span>
    </div>
  ) : (
    <div role="alert" data-testid="account-setup" data-state="failed" className="mb-6 flex items-start gap-2 rounded-lg border border-destructive/30 bg-crit-soft px-4 py-3 text-sm">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden="true" />
      <span>開通失敗，助教已收到通知，會處理後重新建立。各主機的狀態見下方「主機帳號」。</span>
    </div>
  )
}

/** An account's state as an icon: 可使用、建立中、開通失敗、已鎖定、已停用、已刪除 (the words in the tooltip). */
function AccountState({ a }: { a: MyAccount }) {
  const t = `account-state-${a.host}`
  if (a.desired === 'locked') return <StatusMark icon={Ban} tone="muted" label="已停用" testId={t} />
  if (a.desired === 'absent') return <StatusMark icon={Trash2} tone="muted" label="已刪除" testId={t} />
  if (!a.exists) {
    if (a.job_status === 'failed' || a.job_status === 'check_failed') return <StatusMark icon={CircleX} tone="crit" label="開通失敗" testId={t} />
    if (a.job_status === 'ok') return <StatusMark icon={CircleCheck} tone="ok" label="已建立" testId={t} />
    return <StatusMark icon={Hourglass} tone="warn" label="建立中" testId={t} />
  }
  if (a.locked) return <StatusMark icon={Lock} tone="crit" label="已鎖定" testId={t} />
  return <StatusMark icon={CircleCheck} tone="ok" label="可使用" testId={t} />
}

/** A ~/.ssh/config block for the open accounts, so `ssh gpu01` works (key login once a key is added). */
function SshConfigHint({ accounts }: { accounts: MyAccount[] }) {
  const open = accounts.filter((a) => a.address && a.desired === 'present')
  if (!open.length) return null
  const text = open
    .map((a) => `Host ${a.host}\n    HostName ${a.address}\n    User ${a.username}\n    IdentityFile ~/.ssh/id_ed25519`)
    .join('\n\n')
  return (
    <details className="mt-3 max-w-3xl text-sm">
      <summary className="cursor-pointer text-muted-foreground select-none hover:text-foreground">
        想直接打 <code className="font-mono">ssh {open[0].host}</code>？把這段加進自己電腦的 <code className="font-mono">~/.ssh/config</code>
      </summary>
      <div className="mt-2">
        <CopyBlock text={text} label="複製 ~/.ssh/config 設定" />
        <p className="mt-1 text-xs text-muted-foreground">第一次登入仍要用終端機輸入臨時密碼並改密碼；上傳 SSH 金鑰後即可免密碼登入。</p>
      </div>
    </details>
  )
}

function Expiry({ date }: { date: string | null }) {
  const d = daysUntil(date)
  if (!date) return <span className="text-muted-foreground">不限</span>
  return (
    <span className={cn(d !== null && d <= 30 && 'font-medium text-warn-ink', d !== null && d < 0 && 'text-destructive')}>
      {fmtDate(date)}
      {d !== null && d <= 30 && <span className="ml-1 text-xs">（{d >= 0 ? `剩 ${d} 天` : '已過期'}）</span>}
    </span>
  )
}

function Keys({ keys }: { keys: SshKey[] }) {
  const id = useId()
  const qc = useQueryClient()
  const [pubkey, setPubkey] = useState('')
  const add = useMutation({
    mutationFn: (k: string) => api.post<{ key: SshKey; job_id: number | null }>('/api/me/keys', { pubkey: k }),
    onSuccess: (r) => {
      toast.success(r.job_id ? '已新增 SSH 金鑰，正在部署到你的主機帳號' : '已新增 SSH 金鑰')
      setPubkey('')
      void qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
  const revoke = useMutation({
    mutationFn: (keyId: number) => api.post<{ job_id: number | null }>(`/api/me/keys/${keyId}/revoke`),
    onSuccess: () => {
      toast.success('已撤銷 SSH 金鑰，正在從主機帳號移除')
      void qc.invalidateQueries({ queryKey: ['me'] })
    },
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const k = pubkey.trim()
    if (k) add.mutate(k)
  }

  return (
    <>
      {keys.length === 0 ? (
        <EmptyState title="尚未新增 SSH 金鑰" icon={<KeyRound className="size-6" />} className="py-6">
          在下方貼上你的公鑰，會自動部署到你所有可使用的主機帳號。
        </EmptyState>
      ) : (
        <TableWrap>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>類型</TableHead>
                <TableHead>指紋</TableHead>
                <TableHead>註解</TableHead>
                <TableHead>新增時間</TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">狀態</span>
                </TableHead>
                <TableHead className="w-10">
                  <span className="sr-only">動作</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((k) => (
                <TableRow key={k.id} className={cn(k.state === 'revoked' && 'text-muted-foreground')}>
                  <TableCell>{k.type}</TableCell>
                  <TableCell className="font-mono text-xs">{k.fingerprint}</TableCell>
                  <TableCell className="max-w-48 truncate">{k.comment || '—'}</TableCell>
                  <TableCell title={fmtDateTime(k.added_at)}>{fmtDate(k.added_at)}</TableCell>
                  <TableCell>
                    {k.state === 'active' ? (
                      <StatusMark icon={KeyRound} tone="ok" label="有效" />
                    ) : (
                      <StatusMark icon={Ban} tone="muted" label="已撤銷" />
                    )}
                  </TableCell>
                  <TableCell>
                    {k.state === 'active' && (
                      <ConfirmDialog
                        trigger={
                          <IconButton label={`撤銷金鑰 ${k.comment || k.fingerprint}`} tooltip="撤銷" className="text-destructive hover:text-destructive">
                            <Trash2 />
                          </IconButton>
                        }
                        title="撤銷這把 SSH 金鑰？"
                        description={
                          <>
                            <span className="font-mono text-xs break-all">{k.fingerprint}</span>
                            <br />會從你所有主機帳號的 authorized_keys 移除。
                          </>
                        }
                        confirmLabel="撤銷"
                        onConfirm={() => revoke.mutateAsync(k.id)}
                      />
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableWrap>
      )}
      <form onSubmit={submit} className="mt-4 grid max-w-3xl gap-2">
        <Label htmlFor={`${id}-pk`}>新增 SSH 公鑰</Label>
        <Textarea
          id={`${id}-pk`}
          rows={3}
          required
          value={pubkey}
          onChange={(e) => setPubkey(e.target.value)}
          placeholder="ssh-ed25519 AAAA… you@laptop"
          className="font-mono text-xs"
          spellCheck={false}
          aria-describedby={`${id}-pk-hint`}
        />
        <p id={`${id}-pk-hint`} className="text-xs text-muted-foreground">
          單行，ssh-ed25519 / ecdsa-sha2-nistp256 / ssh-rsa（≥ 3072 bits）。請貼公鑰（<code>.pub</code> 檔）內容，不要貼私鑰。
        </p>
        <div>
          <Button type="submit" disabled={add.isPending || !pubkey.trim()}>
            {add.isPending ? '新增中…' : '新增'}
          </Button>
        </div>
      </form>
    </>
  )
}

/** 我的帳號: the temp password, my hosts with their ssh commands, SSH keys and notification settings. */
export default function Me() {
  // GET /api/me changes nothing: the temp password stays until 「我已記下」; poll while accounts are being created
  const q = useQuery({
    queryKey: ['me'],
    queryFn: () => api.get<MeT>('/api/me'),
    refetchInterval: (query) => (query.state.data?.account_setup === 'pending' ? 10_000 : false),
  })

  return (
    <QueryState query={q} skeleton={<SkeletonRows rows={8} />}>
      {(me) => (
        <>
          <PageHeader title="我的帳號" />
          {me.temp_password ? <TempPassword value={me.temp_password} /> : me.account_setup && <SetupNotice state={me.account_setup} />}

          <dl className="mb-8 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border bg-card px-4 py-3 text-sm" data-testid="me-summary">
            <div className="flex items-center gap-2">
              <dt className="sr-only">帳號</dt>
              <dd className="font-mono text-base font-medium">{me.person.username}</dd>
              {me.person.role === 'admin' && <StatusMark icon={ShieldCheck} tone="info" label="管理員" />}
            </div>
            <div className="flex items-center gap-1.5">
              <dt className="text-muted-foreground">到期</dt>
              <dd>
                <Expiry date={me.person.expires_at} />
              </dd>
            </div>
            <div className="flex items-center gap-1.5">
              <dt className="text-muted-foreground">UID</dt>
              <dd className="num">{me.accounts.find((a) => a.uid != null)?.uid ?? '—'}</dd>
            </div>
          </dl>

          <Section title="我的主機" info="所有主機使用同一個帳號名稱與 UID。第一次登入請用終端機 ssh 並輸入臨時密碼後改密碼。">
            {me.accounts.length === 0 ? (
              <EmptyState title="尚未開通任何主機" className="py-6">
                到「申請」填寫需求，助教會為你開通主機。
              </EmptyState>
            ) : (
              <TableWrap>
                <Table data-testid="my-hosts">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <span className="sr-only">狀態</span>
                      </TableHead>
                      <TableHead>主機</TableHead>
                      <TableHead>連線</TableHead>
                      <TableHead className="hidden md:table-cell">主機上的到期日</TableHead>
                      <TableHead className="hidden sm:table-cell">最後活動</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {me.accounts.map((a) => (
                      <TableRow key={a.host}>
                        <TableCell>
                          <AccountState a={a} />
                        </TableCell>
                        <TableCell>
                          <Link to={`/hosts/${encodeURIComponent(a.host)}`} className="font-medium hover:underline">
                            {a.host}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {a.address && a.desired === 'present' ? (
                            <span className="inline-flex items-center gap-1">
                              <code className="font-mono text-xs whitespace-nowrap" data-testid={`ssh-${a.host}`}>
                                ssh {a.username}@{a.address}
                              </code>
                              <CopyButton text={`ssh ${a.username}@${a.address}`} label={`複製 ${a.host} 的 ssh 指令`} />
                            </span>
                          ) : (
                            <span className="text-muted-foreground">—</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          <Expiry date={a.expires} />
                        </TableCell>
                        <TableCell className="hidden sm:table-cell" title={fmtDateTime(a.last_active)}>
                          {fmtRelative(a.last_active)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableWrap>
            )}
            <SshConfigHint accounts={me.accounts} />
          </Section>

          <Section title="SSH 金鑰">
            <Keys keys={me.keys} />
          </Section>

          <NotifySettingsSection />
        </>
      )}
    </QueryState>
  )
}
