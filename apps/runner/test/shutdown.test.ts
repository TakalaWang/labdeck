import { afterEach, beforeEach, expect, test } from 'vitest'
import { type DB, allocUid, config, grant, io, localIso } from '@labdeck/core'
import { outboxIo, sendDue } from '../src/outbox.ts'
import { scheduled } from '../src/runner.ts'
import { NOTIFIED, fresh, localIsoOf, offline, person, prometheus, row, val, vec } from '../../../packages/core/test/helpers.ts'
import { call, err, get, login, ok, post, put } from '../../web/test/client.ts'

// Scheduled shutdowns (api.md 排程關機): the API, the unified notification (one channel post, one email each), its delivery.

const WEBHOOK = 'https://discord.example/api/webhooks/1/secret-token'
const SMTP_CONF = { smtpHost: 'smtp.example.org', smtpPort: 587, smtpSecurity: 'starttls' as const, smtpUser: '', smtpFrom: 'lab@example.org' }

let saved: typeof config
let sent: { http: { url: string; json: any }[]; mail: Record<string, any>[] }

beforeEach(() => {
  saved = { ...config }
  // the lab channel needs only the webhook (no Discord login configured)
  Object.assign(config, { discordWebhookUrl: WEBHOOK, discordClientId: '', discordClientSecret: '' }, SMTP_CONF)
  sent = { http: [], mail: [] }
  outboxIo.createTransport = () => ({ sendMail: async (m: Record<string, unknown>) => void sent.mail.push(m), close: () => {} })
})
afterEach(() => {
  Object.assign(config, saved)
  offline()
})

/** Prometheus where bob runs something on gpu02 (system / root / the bot are nobody's account), or down. */
function metrics(down = false) {
  const calls = prometheus([['lab_user_(cpu_cores|memory_bytes|processes)', [
    vec(1, { __name__: 'up', instance: 'gpu01' }), vec(1, { __name__: 'up', instance: 'gpu02' }),
    vec(3, { __name__: 'lab_user_processes', instance: 'gpu02', user: 'bob' }),
    vec(9, { __name__: 'lab_user_processes', instance: 'gpu02', user: 'system' }),
    vec(2, { __name__: 'lab_user_processes', instance: 'gpu01', user: 'root' }),
    vec(1, { __name__: 'lab_user_processes', instance: 'gpu01', user: 'labbot' }),
  ]]], { down })
  const fetch = io.fetch
  io.fetch = async (url: string, init?: RequestInit) => {
    if (url !== WEBHOOK) return fetch(url, init)
    sent.http.push({ url, json: JSON.parse(String(init!.body)) })
    return new Response(null, { status: 204 })
  }
  return calls
}

function people(con: DB) {
  const mk = (name: string, host: string | null, discordId: string | null, email: string | null) => {
    const pid = person(con, name, { uid: allocUid(con) })
    con.tx(() => {
      con.run('UPDATE people SET discord_id=?, email=? WHERE id=?', discordId, email, pid)
      if (host) grant(con, 'boss', pid, host, true)
    })
    return pid
  }
  return {
    alice: mk('alice', 'gpu01', '123456789012345678', 'alice@example.edu'), // an account on gpu01
    bob: mk('bob', null, null, 'bob@example.edu'), // no account, but processes on gpu02
    carol: mk('carol', 'gpu03', '223456789012345678', 'carol@example.edu'), // elsewhere
  }
}

const at = (days: number, h = 15) => {
  const d = new Date(Date.now() + days * 86_400_000)
  d.setHours(h, 0, 0, 0)
  return d
}
const mmdd = (d: Date) => localIsoOf(d).slice(5, 16).replace('-', '/').replace('T', ' ')

test('preview: who is on the hosts, whom the notice reaches', async () => {
  const con = fresh()
  const p = people(con)
  login(person(con, 'boss', { role: 'admin' }))
  metrics()
  const pv = ok(await get('/api/admin/shutdowns/preview?hosts=gpu02,gpu01,gpu02'))
  expect(pv).toEqual({
    metrics_ok: true,
    hosts: [
      { host: 'gpu01', up: true, users: [{ user: 'alice', processes: false, account: true, person: { id: p.alice, username: 'alice', name: null } }] },
      { host: 'gpu02', up: true, users: [{ user: 'bob', processes: true, account: false, person: { id: p.bob, username: 'bob', name: null } }] },
    ],
    recipients: { people: 2, discord: 1, email: 2 },
  })
  metrics(true) // Prometheus down: managed accounts only
  expect(ok(await get('/api/admin/shutdowns/preview?hosts=gpu02,gpu01'))).toMatchObject({
    metrics_ok: false, hosts: [{ host: 'gpu01', up: null, users: [{ user: 'alice' }] }, { host: 'gpu02', up: null, users: [] }],
    recipients: { people: 1, discord: 1, email: 1 },
  })
  err(await get('/api/admin/shutdowns/preview?hosts=gpu01,nope'), 400, '主機不存在：nope')
  err(await get('/api/admin/shutdowns/preview'), 400)
})

test('a shutdown keeps its target until cancelled or finished', async () => {
  const con = fresh()
  login(person(con, 'boss', { role: 'admin' }))
  metrics()
  const url = '/api/admin/hosts/gpu01'
  const edit = { address: '192.0.2.222', group: 'lab' }
  const plan = { hosts: ['gpu01'], at: 'now' }
  const s = ok(await post('/api/admin/shutdowns', plan))
  ok(await put(url, { ...edit, address: '192.0.2.11', notes: 'maintenance' }))
  err(await put(url, edit), 409, 'gpu01')
  err(await call('DELETE', url, { confirm: 'gpu01' }), 409, 'gpu01')
  ok(await post(`/api/admin/shutdowns/${s.id}/cancel`))
  ok(await put(url, edit))
  const next = ok(await post('/api/admin/shutdowns', plan))
  con.tx(() => con.run("UPDATE jobs SET status='running' WHERE id=?", next.job_id))
  err(await post('/api/admin/shutdowns', plan), 409, 'gpu01')
  err(await call('DELETE', url, { confirm: 'gpu01' }), 409, 'gpu01')
  con.tx(() => con.run("UPDATE jobs SET status='ok' WHERE id=?", next.job_id))
  ok(await call('DELETE', url, { confirm: 'gpu01' }))
})

test('reject a changed target while waiting for live shutdown recipients', async () => {
  const con = fresh()
  login(person(con, 'boss', { role: 'admin' }))
  metrics()
  const fetch = io.fetch
  io.fetch = async (url, init) => {
    con.run("UPDATE hosts SET address='192.0.2.222' WHERE name='gpu01'")
    return fetch(url, init)
  }
  err(await post('/api/admin/shutdowns', { hosts: ['gpu01'], at: 'now' }), 409, '清冊已變更')
  expect(val(con, "SELECT COUNT(*) FROM jobs WHERE kind='shutdown'")).toBe(0)
})

test('schedule, notify once, list, announce, cancel', async () => {
  const con = fresh()
  const p = people(con)
  const boss = person(con, 'boss', { role: 'admin' })
  login(boss)
  metrics()
  const t = at(2)
  for (const [body, msg] of [
    [{ hosts: ['gpu01'], at: localIsoOf(new Date(Date.now() - 5 * 60_000)).slice(0, 16) }, '已過'],
    [{ hosts: ['gpu01'], at: localIsoOf(at(91)).slice(0, 16) }, '90 天'],
    [{ hosts: ['gpu01', 'nope'], at: 'now' }, '主機不存在'],
    [{ hosts: [], at: 'now' }, '請選擇主機'],
    [{ hosts: ['gpu01'], at: 'tomorrow' }, '時間格式'],
  ] as const) err(await post('/api/admin/shutdowns', body), 400, msg)
  expect(val(con, "SELECT COUNT(*) FROM jobs WHERE kind='shutdown'")).toBe(0)

  const s = ok(await post('/api/admin/shutdowns', { hosts: ['gpu02', 'gpu01', 'gpu02'], at: localIsoOf(t).slice(0, 16), note: '  換 UPS  ' }))
  expect(s).toEqual({
    id: s.id, hosts: ['gpu01', 'gpu02'], at: `${localIsoOf(t)}+08:00`, note: '換 UPS', status: 'scheduled', job_id: s.job_id,
    created_by: 'boss', created_at: s.created_at, cancelled_by: null, cancelled_at: null,
  })
  expect(Object.values(row(con, 'SELECT kind, args_json, run_at, status FROM jobs WHERE id=?', s.job_id)!))
    .toEqual(['shutdown', '{"target_hosts": "gpu01,gpu02"}', localIsoOf(t), 'queued'])
  const a = row(con, 'SELECT * FROM announcements WHERE id=?', s.id)!
  expect([a.title, a.body, a.starts_at, a.ends_at, a.hosts, a.shutdown_job_id]).toEqual(['排程關機：gpu01、gpu02',
    '換 UPS\n\n到時系統會自動關機，請在這之前儲存工作、結束程式；關機後要由管理員到現場開機。', localIsoOf(t), null, 'gpu01,gpu02', s.job_id])
  expect(a.reminded_at).not.toBeNull() // no maintenance reminder 24 h before
  expect(JSON.parse(val(con, "SELECT detail_json FROM audit WHERE action='shutdown_schedule'")))
    .toEqual({ at: localIsoOf(t), hosts: ['gpu01', 'gpu02'], job: s.job_id, note: '換 UPS' })
  // the unified notification: ONE channel post mentioning everyone linked, an email each; no opt-in maintenance notice
  const subject = `[Test Lab] 排程關機：gpu01、gpu02 於 ${mmdd(t)}`
  expect(con.all('SELECT channel, event, person_id, to_addr, dedupe_key, subject FROM outbox ORDER BY id').map(Object.values)).toEqual([
    ['discord', 'shutdown', null, 'channel:123456789012345678', `shutdown:${s.id}:scheduled`, subject],
    ['email', 'shutdown', p.alice, 'alice@example.edu', `shutdown:${s.id}:scheduled:${p.alice}`, subject],
    ['email', 'shutdown', p.bob, 'bob@example.edu', `shutdown:${s.id}:scheduled:${p.bob}`, subject],
  ])
  expect(NOTIFIED).toEqual([]) // the channel post is the outbox row, not a second admin post
  const late = new Date(t.getTime() - 23 * 3600_000)
  await scheduled(con, late)
  expect(val(con, "SELECT COUNT(*) FROM outbox WHERE event != 'shutdown'")).toBe(0)

  // delivery: the channel post needs only the webhook; mentions only those people
  await sendDue(con)
  expect(sent.http.length).toBe(1)
  const post0 = sent.http[0].json
  expect(post0.allowed_mentions).toEqual({ parse: [], users: ['123456789012345678'] })
  expect(post0.content).toBe(`<@123456789012345678> **${subject}**\n主機：gpu01、gpu02\n關機時間：${mmdd(t)}\n換 UPS\n`
    + '到時系統會自動關機，請在這之前儲存工作、結束程式；關機後要由管理員到現場開機。\nhttps://portal.test/announcements')
  expect(sent.mail.map((m) => [m.to, m.subject])).toEqual([['alice@example.edu', subject], ['bob@example.edu', subject]])
  expect(con.all('SELECT status FROM outbox').map((r) => r.status)).toEqual(['sent', 'sent', 'sent'])

  // one pending shutdown per host
  err(await post('/api/admin/shutdowns', { hosts: ['gpu03', 'gpu02'], at: 'now' }), 409, 'gpu02')
  const other = ok(await post('/api/admin/shutdowns', { hosts: ['gpu03'], at: localIsoOf(at(1)).slice(0, 16) }))
  err(await post('/api/admin/shutdowns', { hosts: ['gpu03'], at: 'now' }), 409, '已有排程關機尚未完成：gpu03')

  // announced like a maintenance window, with its shutdown
  const listed = ok(await get('/api/announcements')).find((x: any) => x.id === s.id)
  expect(listed.shutdown).toEqual({ at: s.at, hosts: ['gpu01', 'gpu02'], status: 'scheduled', job_id: s.job_id })
  expect(listed.hosts).toEqual(['gpu01', 'gpu02'])
  // the jobs page can't cancel it behind the announcement's back
  err(await post(`/api/admin/jobs/${s.job_id}/cancel`), 400, '主機管理')

  // cancel: the job, the announcement (it ends now), and the notice again
  const c = ok(await post(`/api/admin/shutdowns/${s.id}/cancel`))
  expect([c.status, c.cancelled_by, c.cancelled_at !== null]).toEqual(['cancelled', 'boss', true])
  expect(val(con, 'SELECT status FROM jobs WHERE id=?', s.job_id)).toBe('cancelled')
  expect(ok(await get('/api/announcements')).some((x: any) => x.id === s.id)).toBe(false)
  expect(JSON.parse(val(con, "SELECT detail_json FROM audit WHERE action='shutdown_cancel'"))).toEqual({ job: s.job_id })
  const cancelled = con.all("SELECT channel, person_id, to_addr, subject, body FROM outbox WHERE dedupe_key LIKE ?", `shutdown:${s.id}:cancelled%`)
  expect(cancelled.map((r) => [r.channel, r.person_id, r.to_addr])).toEqual([
    ['discord', null, 'channel:123456789012345678'], ['email', p.alice, 'alice@example.edu'], ['email', p.bob, 'bob@example.edu']])
  expect(cancelled[0].subject).toBe(`[Test Lab] 取消排程關機：gpu01、gpu02 於 ${mmdd(t)}`)
  expect(cancelled[0].body).toContain(`原定關機時間：${mmdd(t)}（已取消，不會關機）`)
  err(await post(`/api/admin/shutdowns/${s.id}/cancel`), 409, '已取消')
  // a job already started can't be cancelled
  con.tx(() => con.run("UPDATE jobs SET status='running' WHERE id=?", other.job_id))
  err(await post(`/api/admin/shutdowns/${other.id}/cancel`), 409, '已開始執行，無法取消')
  err(await post('/api/admin/shutdowns/999/cancel'), 404)

  // the list: pending first, then the recent ones
  const all = ok(await get('/api/admin/shutdowns'))
  expect(all.map((x: any) => [x.id, x.status])).toEqual([[other.id, 'running'], [s.id, 'cancelled']])

  // calendars: listed like other announcements; the cancelled one is STATUS:CANCELLED in the iCal feed
  const ics = (await get('/api/calendar.ics')).text.replace(/\r\n /g, '').split('\r\n')
  const i = ics.indexOf(`UID:announcement-${s.id}@portal.test`)
  expect(ics.slice(i, ics.indexOf('END:VEVENT', i))).toEqual(expect.arrayContaining(['STATUS:CANCELLED', 'SUMMARY:[維護] 排程關機：gpu01、gpu02']))
  const j = ics.indexOf(`UID:announcement-${other.id}@portal.test`)
  expect(ics.slice(j, ics.indexOf('END:VEVENT', j))).not.toContain('STATUS:CANCELLED')
  const cal = ok(await get(`/api/calendar?start=${localIso(new Date()).slice(0, 10)}&end=${localIsoOf(at(3)).slice(0, 10)}`))
  expect(cal.events.find((e: any) => e.id === s.id).shutdown.status).toBe('cancelled')
})

test('nobody linked Discord: the channel post still goes out, without mentions', async () => {
  const con = fresh()
  login(person(con, 'boss', { role: 'admin' }))
  metrics()
  const s = ok(await post('/api/admin/shutdowns', { hosts: ['gpu03'], at: 'now' }))
  expect(s.status).toBe('scheduled')
  expect(row(con, 'SELECT to_addr FROM outbox')!.to_addr).toBe('channel:')
  await sendDue(con)
  expect(sent.http.map((h) => h.json.allowed_mentions)).toEqual([{ parse: [], users: [] }])
  expect(sent.http[0].json.content.startsWith('**[Test Lab] 排程關機：gpu03 於 ')).toBe(true)
  Object.assign(config, { discordWebhookUrl: '', smtpHost: '' }) // nothing configured: nothing queued
  con.tx(() => con.run("UPDATE jobs SET status='queued' WHERE id=?", s.job_id))
  ok(await post(`/api/admin/shutdowns/${s.id}/cancel`))
  expect(val(con, 'SELECT COUNT(*) FROM outbox')).toBe(1)
})
