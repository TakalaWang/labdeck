import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  ArrowRight,
  ClipboardList,
  Cpu,
  Gpu,
  Hourglass,
  KeyRound,
  LifeBuoy,
  LogIn,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
  UserPlus,
} from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { Link, useSearchParams } from '@/lib/router'

import { AnnouncementList } from '@/components/announcement-list'
import { StatusMark } from '@/components/hint'
import { PageHeader, Section } from '@/components/page'
import { RegistrationStatus } from '@/components/registration-status'
import { ErrorState, SkeletonCards, SkeletonRows } from '@/components/states'
import { Button } from '@/components/ui/button'
import { useDocumentTitle } from '@/hooks/use-document-title'
import { usePendingRequests } from '@/hooks/use-pending-requests'
import { api, loginHref } from '@/lib/api'
import { daysUntil, fmtBytes, fmtCores, fmtDate } from '@/lib/format'
import { useAccess } from '@/lib/session'
import type { Announcement, Me, MyUsage, Summary } from '@/lib/types'
import { cn } from '@/lib/utils'

/** One line: how many GPUs are free right now, linking to 主機 (filtered to hosts with a free card). */
function FreeGpus({ s }: { s: Summary }) {
  const known = s.gpus_idle !== null
  const pct = known && s.gpus_total ? ((s.gpus_idle ?? 0) / s.gpus_total) * 100 : 0
  return (
    <Link
      to="/hosts?free=1"
      data-testid="home-free-gpus"
      className="group flex items-center gap-3 rounded-lg border bg-card px-4 py-3 transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <Gpu className={cn('size-5 shrink-0', known && s.gpus_idle ? 'text-ok' : 'text-muted-foreground')} aria-hidden="true" />
      <span className="min-w-0">
        {known ? (
          <>
            現在有 <span className="num text-lg font-semibold text-ok-ink">{s.gpus_idle}</span>
            <span className="num text-muted-foreground"> / {s.gpus_total}</span> 張 GPU 有空
          </>
        ) : (
          <span className="text-muted-foreground">監控資料暫時無法取得，看不到有空的 GPU</span>
        )}
      </span>
      {known && (
        <span className="ml-auto hidden h-1.5 w-32 overflow-hidden rounded-full bg-track sm:block" aria-hidden="true">
          <span className="block h-full rounded-full bg-ok" style={{ width: `${pct}%` }} />
        </span>
      )}
      <ArrowRight className={cn('size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5', !known && 'ml-auto')} aria-hidden="true" />
    </Link>
  )
}

/** How many announcements the home page shows before 「全部公告」. */
const LATEST = 3

/** 我的程序: what I'm running right now, per host (GPU cards first). */
function MyProcesses() {
  const q = useQuery({ queryKey: ['me', 'usage'], queryFn: () => api.get<MyUsage>('/api/me/usage'), refetchInterval: 15_000 })
  const rows = useMemo(() => {
    const u = q.data
    if (!u) return []
    const hosts = [...new Set([...u.gpu_processes.map((p) => p.host), ...u.cpu_mem.map((c) => c.host)])].sort()
    return hosts.map((host) => {
      const gpus = u.gpu_processes.filter((p) => p.host === host)
      return {
        host,
        cards: [...new Set(gpus.map((p) => p.gpu))].sort((a, b) => a - b),
        gpuMem: gpus.reduce((n, p) => n + p.mem_bytes, 0),
        comms: [...new Set(gpus.map((p) => p.comm))],
        cpu: u.cpu_mem.find((c) => c.host === host) ?? null,
      }
    })
  }, [q.data])
  return (
    <section aria-labelledby="my-procs-title" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4" data-testid="my-processes">
      <h2 id="my-procs-title" className="flex items-center gap-2 text-base font-semibold">
        <Activity className="size-4 text-muted-foreground" aria-hidden="true" /> 我的程序
      </h2>
      {q.isError ? (
        <p className="text-sm text-muted-foreground">監控資料暫時無法取得。</p>
      ) : !q.data ? (
        <SkeletonRows rows={2} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          目前沒有執行中的程序。
          <Link to="/hosts?free=1" className="ml-1 font-medium text-primary hover:underline">
            找空的 GPU
          </Link>
        </p>
      ) : (
        <ul className="divide-y">
          {rows.map((r) => (
            <li key={r.host} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0">
              <Link to={`/hosts/${encodeURIComponent(r.host)}#users`} className="font-medium hover:underline">
                {r.host}
              </Link>
              <span className="num flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                {r.cards.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-foreground" title={r.comms.join('、')}>
                    <Gpu className="size-3.5 text-primary" aria-hidden="true" />
                    GPU {r.cards.map((c) => `#${c}`).join(' ')} · {fmtBytes(r.gpuMem, 1)}
                  </span>
                )}
                {r.cpu && (
                  <span className="inline-flex items-center gap-1">
                    <Cpu className="size-3.5" aria-hidden="true" />
                    {fmtCores(r.cpu.cpu_cores)} · {fmtBytes(r.cpu.mem_bytes, 1)}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** 我的帳號 at a glance: account, role, expiry and the hosts I can log in to. */
function MyAccountCard() {
  const a = useAccess()
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const u = a.user
  const days = daysUntil(u?.expires_at)
  const open = q.data?.accounts.filter((x) => x.desired === 'present') ?? []
  return (
    <section aria-labelledby="my-account-title" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4" data-testid="my-status">
      <div className="flex items-center justify-between gap-2">
        <h2 id="my-account-title" className="flex items-center gap-2 text-base font-semibold">
          <KeyRound className="size-4 text-muted-foreground" aria-hidden="true" /> 我的帳號
        </h2>
        <Link to="/me" className="inline-flex items-center gap-0.5 text-sm text-primary hover:underline">
          管理 <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-base font-medium">{u?.username}</span>
        {u?.role === 'admin' && <StatusMark icon={ShieldCheck} tone="info" label="管理員" />}
        <span className={cn('text-sm', days !== null && days <= 30 ? 'font-medium text-warn-ink' : 'text-muted-foreground')}>
          {u?.expires_at ? `${days !== null && days >= 0 ? `到 ${fmtDate(u.expires_at)}（剩 ${days} 天）` : '已過期'}` : '不到期'}
        </span>
      </p>
      {q.data && (
        <ul className="flex flex-wrap gap-1.5" aria-label="我的主機">
          {open.length === 0 ? (
            <li className="text-sm text-muted-foreground">尚未開通任何主機</li>
          ) : (
            open.map((x) => (
              <li key={x.host}>
                <Link
                  to={`/hosts/${encodeURIComponent(x.host)}`}
                  className="inline-flex h-6 items-center gap-1.5 rounded-md border px-2 text-xs font-medium hover:border-primary/40"
                >
                  <span
                    className={cn('size-1.5 rounded-full', x.exists && !x.locked ? 'bg-ok' : x.locked ? 'bg-destructive' : 'bg-warn')}
                    aria-hidden="true"
                  />
                  {x.host}
                  <span className="sr-only">（{x.exists && !x.locked ? '可使用' : x.locked ? '已鎖定' : '建立中'}）</span>
                </Link>
              </li>
            ))
          )}
        </ul>
      )}
    </section>
  )
}

/**
 * Account setup on the home page: the temp password waiting on 我的帳號 (until 「我已記下」), accounts being created,
 * or their jobs failed. GET /api/me changes nothing, so asking here is safe.
 */
function AccountSetupBanner() {
  const q = useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/api/me') })
  const me = q.data
  if (!me) return null
  if (me.temp_password) {
    return (
      <Link
        to="/me"
        data-testid="home-temp-password"
        className="mb-4 flex items-center gap-3 rounded-xl border-2 border-warn bg-warn-soft px-4 py-3 text-warn-ink transition-colors hover:bg-warn/20 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
      >
        <ShieldAlert className="size-5 shrink-0" aria-hidden="true" />
        <span className="font-semibold">帳號已開通：請到我的帳號查看臨時密碼</span>
        <ArrowRight className="ml-auto size-4 shrink-0" aria-hidden="true" />
      </Link>
    )
  }
  if (me.account_setup === 'pending') {
    return (
      <div role="status" className="mb-4 flex items-center gap-2 rounded-lg border bg-accent/40 px-4 py-3 text-sm">
        <Hourglass className="size-4 shrink-0 text-primary" aria-hidden="true" />
        帳號建立中，完成後會在「<Link to="/me" className="font-medium text-primary hover:underline">我的帳號</Link>」顯示臨時密碼。
      </div>
    )
  }
  if (me.account_setup === 'failed') {
    return (
      <div role="alert" className="mb-4 flex items-center gap-2 rounded-lg border border-destructive/30 bg-crit-soft px-4 py-3 text-sm">
        <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
        帳號開通失敗，助教已收到通知。詳情見「<Link to="/me" className="font-medium text-primary hover:underline">我的帳號</Link>」。
      </div>
    )
  }
  return null
}

/** Admins: how many registrations / host requests wait on 待指派 (the only admin item on the home page). */
function PendingRequestsCard() {
  const n = usePendingRequests()
  if (n === null) return null
  return (
    <Link
      to="/admin/requests"
      data-testid="home-pending-requests"
      className={cn(
        'group flex items-center gap-3 rounded-lg border bg-card px-4 py-3 transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:w-60',
        n > 0 && 'border-warn/50 bg-warn-soft/50',
      )}
    >
      <UserPlus className={cn('size-5 shrink-0', n > 0 ? 'text-warn-ink' : 'text-muted-foreground')} aria-hidden="true" />
      <span>
        待指派 <span className="num text-lg font-semibold">{n}</span> 筆
      </span>
      <ArrowRight className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
    </Link>
  )
}

function MemberHome() {
  const a = useAccess()
  const q = useQuery({
    queryKey: ['summary'],
    queryFn: () => api.get<Summary>('/api/summary'),
    refetchInterval: 30_000,
  })
  const s = q.data
  const days = daysUntil(a.user?.expires_at)

  return (
    <>
      <PageHeader title="首頁" />
      <AccountSetupBanner />
      {days !== null && days <= 30 && (
        <div role="status" className="mb-4 rounded-lg border border-warn/40 bg-warn-soft px-4 py-3 text-sm text-warn-ink">
          你的實驗室帳號將於 <strong>{a.user?.expires_at}</strong> 到期
          {days >= 0 ? `（剩 ${days} 天）` : '（已過期）'}，如需延長請聯絡助教。
        </div>
      )}
      <div className="mb-4 flex flex-col gap-3 sm:flex-row">
        <div className="min-w-0 flex-1">
          {q.isError && !s ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : s ? <FreeGpus s={s} /> : <SkeletonRows rows={1} />}
        </div>
        <PendingRequestsCard />
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <MyProcesses />
        <MyAccountCard />
      </div>
      <Section
        title="最新公告"
        actions={
          <Link to="/announcements" className="inline-flex items-center gap-0.5 text-sm text-primary hover:underline">
            全部 <ArrowRight className="size-3.5" aria-hidden="true" />
          </Link>
        }
      >
        {s ? <AnnouncementList items={s.announcements.slice(0, LATEST)} /> : <SkeletonRows rows={2} />}
      </Section>
    </>
  )
}

function PublicAnnouncements() {
  const q = useQuery({ queryKey: ['announcements'], queryFn: () => api.get<Announcement[]>('/api/announcements') })
  return (
    <Section title="公告" className="mt-8">
      {q.data ? <AnnouncementList items={q.data} /> : q.isError ? <ErrorState error={q.error} /> : <SkeletonRows rows={2} />}
    </Section>
  )
}

function Welcome({ children }: { children: ReactNode }) {
  const a = useAccess()
  useDocumentTitle('首頁')
  return (
    <div className="rounded-xl border bg-card p-6 sm:p-8">
      <h1 className="text-2xl font-semibold tracking-tight">{a.siteName}</h1>
      <p className="mt-2 max-w-prose text-muted-foreground">實驗室 GPU 主機的即時狀態、帳號申請與 SSH 金鑰管理。</p>
      <div className="mt-5">{children}</div>
    </div>
  )
}

/** /auth/callback redirects failed logins to /?login_error=oauth|identity (api.md). */
function LoginError() {
  const a = useAccess()
  const [params, setParams] = useSearchParams()
  const code = params.get('login_error')
  if (!code) return null
  const dismiss = () => {
    const next = new URLSearchParams(params)
    next.delete('login_error')
    setParams(next, { replace: true })
  }
  return (
    <div
      role="alert"
      data-testid="login-error"
      className="mb-4 flex items-start justify-between gap-3 rounded-lg border border-destructive/30 bg-crit-soft px-4 py-3 text-sm text-destructive"
    >
      <span className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        {code === 'identity'
          ? `登入失敗：無法從 ${a.oauthName} 取得有效的身分，請聯絡網管。`
          : `登入失敗：${a.oauthName} 登入未完成，請再試一次。`}
      </span>
      <button type="button" onClick={dismiss} className="shrink-0 text-xs underline-offset-2 hover:underline">
        關閉
      </button>
    </div>
  )
}

export default function Home() {
  return (
    <>
      <LoginError />
      <HomeBody />
    </>
  )
}

function HomeBody() {
  const a = useAccess()
  if (a.isPending) return <SkeletonCards count={2} className="lg:grid-cols-2" />
  if (a.isError) return <ErrorState error={a.error} onRetry={() => void a.refetch()} />
  if (a.isMember) return <MemberHome />

  if (!a.loggedIn) {
    return (
      <>
        <Welcome>
          <Button asChild size="lg" data-testid="login">
            <a href={loginHref('/')}>
              <LogIn /> 使用 {a.oauthName} 登入
            </a>
          </Button>
        </Welcome>
        <PublicAnnouncements />
      </>
    )
  }

  // Logged in with SSO but not (or no longer) an active member.
  return (
    <>
      <Welcome>
        {a.user ? (
          <p className="text-sm">你的實驗室帳號目前為停用狀態，如有疑問請聯絡網管。</p>
        ) : (
          <div className="flex flex-col items-start gap-3">
            <RegistrationStatus
              fallback={
                <p className="text-sm">
                  你已用 {a.oauthName} 登入（{a.session?.identity?.sso_id}），但尚未開通實驗室帳號：先到「申請」填寫需求，助教會為你建立帳號並指派主機。
                </p>
              }
            />
            <div className="flex flex-wrap gap-2">
              <Button asChild size="lg">
                <Link to="/apply">
                  <ClipboardList /> 申請 / 查看進度
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline">
                <Link to="/help">
                  <LifeBuoy /> 說明中心
                </Link>
              </Button>
            </div>
          </div>
        )}
      </Welcome>
      <PublicAnnouncements />
    </>
  )
}
