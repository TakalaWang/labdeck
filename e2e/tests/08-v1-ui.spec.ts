import { expect, test, type APIRequestContext } from '@playwright/test';
import { api, login } from './helpers';

// The v1 pages in the browser, on the state the earlier specs leave (gpu01 monitored, dave with a Discord link and
// an account there): 排程關機 from 主機管理 and its cancellation (one notice each), the add-host checklist,
// 申請 for a member, and the links that moved. Run after 04-notify and 07-shutdown.
test.describe.configure({ mode: 'serial' });

const SINK = 'http://localhost:9999/_sink';
type Sink = { webhooks: { path: string; body: any }[]; mails: { to: string[]; subject: string; body: string }[] };
const sink = async (request: APIRequestContext): Promise<Sink> => (await request.get(SINK)).json();

test('an admin schedules a shutdown of gpu01 from 主機管理, members see it, the admin cancels it', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const errors: string[] = [];
  admin.on('pageerror', (e) => errors.push(e.message));
  await login(admin, 'tester');
  const before = await sink(admin.request);

  await admin.goto('/admin/hosts');
  await admin.getByTestId('select-gpu01').click();
  await expect(admin.getByTestId('selection-bar')).toContainText('已選 1 台');
  await admin.getByTestId('schedule-shutdown').click();
  const dialog = admin.getByTestId('shutdown-dialog');
  await expect(dialog.getByTestId('shutdown-affected')).toContainText('gpu01');
  await expect(dialog.getByTestId('shutdown-recipients')).toContainText('Discord 提及');
  const preview = await api(admin.request, 'GET', '/api/admin/shutdowns/preview?hosts=gpu01');
  // a day ahead: nothing runs during the test
  const at = new Date(Date.now() + 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  await dialog.getByTestId('shutdown-at').fill(`${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`);
  await dialog.getByLabel(/說明/).fill('e2e UI 排程關機');
  await dialog.getByTestId('shutdown-confirm').click();
  await expect(admin.getByText(/已排程關機：gpu01/).first()).toBeVisible();
  const list = admin.getByTestId('shutdown-list');
  const row = list.locator('[data-status="scheduled"]').filter({ hasText: 'gpu01' }).first();
  await expect(row).toBeVisible();

  // the announcement carries it, for members too
  const member = await (await browser.newContext()).newPage();
  await login(member, 'carol');
  await member.goto('/announcements');
  const ann = member.getByRole('listitem').filter({ hasText: 'e2e UI 排程關機' });
  await expect(ann.getByTestId('announcement-shutdown')).toHaveAttribute('data-status', 'scheduled');

  // one Discord post (mentioning whoever linked Discord) and one email per affected person with an address
  await expect.poll(async () => (await sink(admin.request)).webhooks.length, { timeout: 30_000 }).toBeGreaterThan(before.webhooks.length);
  const s1 = await sink(admin.request);
  const posts = s1.webhooks.slice(before.webhooks.length).filter((w) => String(w.body.content).includes('gpu01'));
  expect(posts).toHaveLength(1);
  expect(posts[0].body.allowed_mentions.users).toHaveLength(preview.recipients.discord);
  await expect.poll(async () => (await sink(admin.request)).mails.slice(before.mails.length).filter((m) => m.subject.includes('排程關機')).length,
    { timeout: 30_000 }).toBe(preview.recipients.email);

  // cancel from the list: the same unified notice again, the job never runs
  const mid = await sink(admin.request);
  await row.getByRole('button', { name: /取消 gpu01 的排程關機/ }).click();
  await admin.getByRole('alertdialog').getByRole('button', { name: '取消關機' }).click();
  await expect(admin.getByText('已取消 gpu01 的排程關機').first()).toBeVisible();
  await expect(list.locator('[data-status="cancelled"]').filter({ hasText: 'gpu01' }).first()).toBeVisible();
  await expect.poll(async () => (await sink(admin.request)).webhooks.slice(mid.webhooks.length).filter((w) => String(w.body.content).includes('取消')).length,
    { timeout: 30_000 }).toBe(1);
  const shutdowns: any[] = await api(admin.request, 'GET', '/api/admin/shutdowns');
  const job = await api(admin.request, 'GET', `/api/admin/jobs/${shutdowns.find((s) => s.status === 'cancelled').job_id}`);
  expect(job.status).toBe('cancelled');
  expect(errors).toEqual([]);
});

test('adding a host is a checklist: bootstrap command, then 「已完成，開始監控」 queues agents and collect', async ({ page }) => {
  await login(page, 'tester');
  await page.goto('/admin/hosts');
  await page.getByTestId('add-host').click();
  const dialog = page.getByTestId('add-host-dialog');
  await dialog.getByLabel('名稱').fill('gpu97');
  await dialog.getByLabel('位址').fill('192.0.2.97');
  await dialog.getByLabel('區域').fill('e2e');
  await dialog.getByRole('button', { name: '新增' }).click();
  const list = dialog.getByTestId('monitoring-checklist-gpu97');
  await expect(list).toContainText('bootstrap');
  await expect(list.getByRole('button', { name: /複製 bootstrap 指令/ })).toBeVisible();
  await list.getByTestId('start-monitoring').click();
  await expect(list).toContainText(/等待安裝|正在安裝監控|監控安裝未完成/);
  await expect(list.getByTestId('start-monitoring')).toHaveCount(0);
  const jobs: any[] = await api(page.request, 'GET', '/api/admin/jobs');
  const mine = jobs.filter((j) => j.target_hosts.includes('gpu97'));
  expect(mine.map((j) => j.kind).sort()).toEqual(['agents', 'collect']);
  // the generic install / collect buttons are gone; the manual actions live in ⋯
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /安裝\/更新監控|^收集資料$/ })).toHaveCount(0);
  // clean up: the jobs would only fail against a host that doesn't exist
  for (const j of mine) await api(page.request, 'POST', `/api/admin/jobs/${j.id}/cancel`);
  await api(page.request, 'DELETE', '/api/admin/hosts/gpu97', { confirm: 'gpu97' });
});

test('申請 replaces the request form on 我的帳號; old links point to the new pages', async ({ page }) => {
  await login(page, 'carol'); // dave was offboarded in 06
  await page.goto('/me');
  await expect(page.locator('main h1')).toHaveText('我的帳號');
  await expect(page.getByText('申請使用其他主機')).toHaveCount(0);
  await expect(page.getByRole('form', { name: '申請使用主機' })).toHaveCount(0);
  await page.goto('/me#host-request');
  await expect(page.getByTestId('more-gpus')).toHaveCount(0);
  await page.locator('[data-sidebar="sidebar"]').getByRole('link', { name: '申請' }).click();
  await expect(page).toHaveURL(/\/apply$/);
  await expect(page.getByTestId('host-request-form').or(page.getByTestId('host-request-pending'))).toBeVisible();
  await expect(page.getByTestId('my-requests')).toBeVisible();
  await expect(page.getByRole('region', { name: '首次帳號申請' })).toContainText('gpu01');
  await page.goto('/hosts');
  await expect(page.getByTestId('more-gpus')).toHaveCount(0);
});
