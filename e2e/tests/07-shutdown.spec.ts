import { expect, test, type APIRequestContext } from '@playwright/test';
import { api, dc, login, waitForJob } from './helpers';

// Scheduled shutdowns (docs/api.md 排程關機) through the API, against gpu01 (bootstrapped and monitored since 01).
// gpu01's `shutdown` is a stub that only logs (e2e/target/Dockerfile). erin gets an account on gpu01 and links Discord,
// so the one channel post mentions her and she is mailed. Run after 01–06.
test.describe.configure({ mode: 'serial' });

const SINK = 'http://localhost:9999/_sink';
const LOG = '/var/log/labdeck-shutdown.log';
const gpu01 = (...cmd: string[]) => dc('exec', '-T', 'gpu01', ...cmd);
const sink = async (request: APIRequestContext) => (await request.get(SINK)).json();
const posts = async (request: APIRequestContext, text: string) =>
  (await sink(request)).webhooks.filter((w: any) => typeof w.body?.content === 'string' && w.body.content.includes(text));
const mails = async (request: APIRequestContext, text: string) =>
  (await sink(request)).mails.filter((m: any) => m.to.includes('erin@example.edu') && m.subject.includes(text));

test('schedule a shutdown of gpu01: it runs, notifies once; a cancelled one never runs', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  await login(admin, 'tester');
  const erin = await (await browser.newContext()).newPage();
  await login(erin, 'erin');
  let erinId = '';

  await test.step('erin registers, gets gpu01, links Discord', async () => {
    await api(erin.request, 'POST', '/api/register',
      { name: 'Erin', username: 'erin', purpose: 'e2e shutdown', gpus: 1, min_vram_gb: null, until: '2099-01-01' });
    const req = (await api(admin.request, 'GET', '/api/admin/requests')).find((r: any) => r.username === 'erin' && r.status === 'pending');
    await api(admin.request, 'POST', `/api/admin/requests/${req.id}/assign`, { username: 'erin', hosts: ['gpu01'] });
    await erin.goto('/auth/discord/start');
    await expect(erin).toHaveTitle('Mock Discord');
    await erin.getByPlaceholder('discord_name').fill('erin');
    await erin.getByRole('button', { name: 'Authorize' }).click();
    await erin.waitForURL(/\/me/);
    erinId = (await sink(admin.request)).discord_users.erin;
    expect(erinId).toMatch(/^\d{18}$/);
    expect((await api(erin.request, 'GET', '/api/me/notifications')).discord.linked).toBe(true);
  });

  await test.step('the preview lists erin and whom the notice reaches', async () => {
    const pv = await api(admin.request, 'GET', '/api/admin/shutdowns/preview?hosts=gpu01');
    expect(pv.hosts.map((h: any) => h.host)).toEqual(['gpu01']);
    expect(pv.hosts[0].users.find((u: any) => u.user === 'erin')).toMatchObject({ account: true, person: { username: 'erin' } });
    expect(pv.recipients.discord).toBeGreaterThanOrEqual(1);
    expect(pv.recipients.email).toBeGreaterThanOrEqual(1);
  });

  const note = `e2e 關機 ${Date.now()}`;
  await test.step('shut gpu01 down now: the job runs the (stubbed) shutdown', async () => {
    gpu01('rm', '-f', LOG);
    const s = await api(admin.request, 'POST', '/api/admin/shutdowns', { hosts: ['gpu01'], at: 'now', note });
    expect(s).toMatchObject({ hosts: ['gpu01'], note, status: 'scheduled', cancelled_at: null });
    const job = await waitForJob(admin.request, s.job_id);
    expect(job.status, job.output ?? '').toBe('ok');
    // the playbook starts it in the background two seconds later
    await expect.poll(() => gpu01('bash', '-c', `cat ${LOG} 2>/dev/null || true`), { timeout: 60_000, intervals: [2_000] })
      .toContain('shutdown -h now');
    expect(gpu01('cat', LOG).trim().split('\n').length).toBe(1);
    const listed = (await api(admin.request, 'GET', '/api/announcements')).find((a: any) => a.id === s.id);
    expect(listed).toMatchObject({ title: '排程關機：gpu01', hosts: ['gpu01'], shutdown: { status: 'done', job_id: s.job_id } });
    expect((await api(admin.request, 'GET', '/api/admin/shutdowns')).find((x: any) => x.id === s.id).status).toBe('done');
  });

  await test.step('ONE channel post mentions erin; erin is mailed', async () => {
    await expect.poll(async () => (await posts(admin.request, note)).length, { timeout: 60_000, intervals: [1_000] }).toBe(1);
    const [post] = await posts(admin.request, note);
    expect(post.body.content).toContain(`<@${erinId}>`);
    expect(post.body.content).toContain('排程關機：gpu01 於');
    expect(post.body.allowed_mentions.parse).toEqual([]);
    expect(post.body.allowed_mentions.users).toContain(erinId);
    await expect.poll(async () => (await mails(admin.request, '排程關機：gpu01')).length, { timeout: 60_000, intervals: [1_000] })
      .toBeGreaterThanOrEqual(1);
    expect((await mails(admin.request, '排程關機：gpu01'))[0].body).toContain(note);
    await admin.waitForTimeout(6_000); // the sender runs every 5 s: still one post
    expect((await posts(admin.request, note)).length).toBe(1);
  });

  await test.step('a shutdown cancelled ahead of time never runs; the cancellation is announced the same way', async () => {
    const later = `e2e 取消 ${Date.now()}`;
    const at = new Date(Date.now() + 86_400_000).toISOString();
    const s = await api(admin.request, 'POST', '/api/admin/shutdowns', { hosts: ['gpu01'], at, note: later });
    expect(s.status).toBe('scheduled');
    const c = await api(admin.request, 'POST', `/api/admin/shutdowns/${s.id}/cancel`);
    expect(c).toMatchObject({ status: 'cancelled', cancelled_by: 'tester' });
    expect((await api(admin.request, 'GET', `/api/admin/jobs/${s.job_id}`)).status).toBe('cancelled');
    expect((await api(admin.request, 'GET', '/api/announcements')).some((a: any) => a.id === s.id)).toBe(false);
    await expect.poll(async () => (await posts(admin.request, later)).map((p: any) => p.body.content.includes('取消排程關機')),
      { timeout: 60_000, intervals: [1_000] }).toEqual([false, true]);
    expect((await posts(admin.request, later))[1].body.content).toContain(`<@${erinId}>`);
    await expect.poll(async () => (await mails(admin.request, '取消排程關機：gpu01')).length, { timeout: 60_000, intervals: [1_000] })
      .toBeGreaterThanOrEqual(1);
    expect(gpu01('cat', LOG).trim().split('\n').length).toBe(1); // only the first one ran
  });
});
