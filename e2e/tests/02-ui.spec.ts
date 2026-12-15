import { expect, test, type Page } from '@playwright/test';
import { api, BASE_URL, csrf, dc, login, waitForJob } from './helpers';

// Browser-driven checks on top of the state 01-api-flow leaves behind (gpu01 monitored + collected,
// alice/bob unmanaged until alice is bulk-adopted below, carol created then locked). Tests depend on each other: run in order.
test.describe.configure({ mode: 'serial' });

/** Record uncaught page errors so a crashed render can't hide behind a heading that was already visible. */
function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`${page.url()}: ${e.message}`));
  return errors;
}

/** Navigate, let the data load, then require: a page heading, no error boundary, no metrics outage. */
async function pageOk(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('main h1').first(), path).toBeVisible();
  await expect(page.getByText('頁面發生錯誤'), path).toHaveCount(0);
  await expect(page.getByText('監控資料暫時無法取得'), path).toHaveCount(0);
}

test('anonymous visitor sees the SSO login button', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('login')).toContainText('MockSSO');
});

test('admin opens a host and its charts', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'tester');
  await pageOk(page, '/');
  // home: free GPUs in one line (to 主機), the 待指派 count for admins, no host health or fleet charts
  await expect(page.getByTestId('home-free-gpus')).toBeVisible();
  await expect(page.getByTestId('home-pending-requests')).toBeVisible();
  await expect(page.getByTestId('my-processes')).toBeVisible();
  await expect(page.getByTestId('host-health-gpu01')).toHaveCount(0);
  await pageOk(page, '/hosts');
  await expect(page.getByTestId('gpu-strip')).toBeVisible();
  const card = page.getByTestId('host-card-gpu01');
  await expect(card).toBeVisible();
  await page.getByTestId('view-table').click(); // the dense view
  await expect(page).toHaveURL(/\/hosts\?view=table$/);
  await expect(page.getByTestId('host-row-gpu01')).toBeVisible();
  await page.getByTestId('view-cards').click();
  await card.getByRole('link', { name: 'gpu01' }).first().click();
  await expect(page).toHaveURL(/\/hosts\/gpu01$/);
  await expect(page.getByText(/Ubuntu 20\.04/).first()).toBeVisible();
  await expect(page.locator('.recharts-surface').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('tab', { name: '7 天' }).click();
  await expect(page.locator('.recharts-surface').first()).toBeVisible();
  // one page: 規格與狀態 / GPU / 使用者 / 磁碟 / 趨勢, a sticky in-page nav
  const nav = page.getByRole('navigation', { name: 'gpu01 段落' });
  await nav.getByRole('link', { name: '磁碟' }).click();
  await expect(page).toHaveURL(/\/hosts\/gpu01#disk$/);
  await expect(page.locator('#disk').getByText('檔案系統')).toBeVisible();
  await expect(page.locator('#users').getByTestId('host-users')).toBeVisible();
  await page.goto('/hosts/gpu01?tab=disk'); // an old tab link lands on its section
  await expect(page).toHaveURL(/\/hosts\/gpu01#disk$/);
  await expect(page.getByText(/IPMI|BMC/)).toHaveCount(0); // remote power control is gone
  expect(errors).toEqual([]);
});

test('the sidebar has the grouped navigation', async ({ page }) => {
  await login(page, 'tester');
  await pageOk(page, '/');
  const sidebar = page.locator('[data-sidebar="sidebar"]').first();
  const links = await sidebar.getByRole('link').allInnerTexts();
  expect(links.map((t) => t.trim()).filter(Boolean)).toEqual(['E2E Lab', '首頁', '主機', '申請', '公告與維護', '說明中心', '我的帳號',
    '待指派', '人員與帳號', '主機管理', '維運']);
  await sidebar.getByRole('link', { name: '主機', exact: true }).click();
  await expect(page).toHaveURL(/\/hosts$/);
  await expect(page.locator('main h1')).toHaveText('主機');
  await page.getByRole('navigation', { name: '主機分頁' }).getByRole('link', { name: '使用統計' }).click();
  await expect(page).toHaveURL(/\/hosts\?tab=stats$/);
  await expect(page.getByTestId('month-to-date')).toBeVisible(); // this month so far, no extra button
  await expect(sidebar.getByRole('link', { name: '主機', exact: true })).toHaveAttribute('data-active', 'true');
  await expect(page).toHaveTitle('使用統計 · 主機 · E2E Lab');
  // no subtitle lines under page titles; explanations sit behind ⓘ
  await pageOk(page, '/admin/requests');
  await expect(page.getByText('這不是審核')).toHaveCount(0);
  await page.getByTestId('info-tip').first().click();
  await expect(page.getByTestId('info-tip-content')).toContainText('按「指派」就會建立帳號，這不是審核');
  // an identity that isn't a member sees four pages
  const newcomer = await (await page.context().browser()!.newContext()).newPage();
  await login(newcomer, 'nobody');
  await newcomer.goto('/');
  const navNew = newcomer.locator('[data-sidebar="sidebar"]').first();
  await expect(navNew.getByRole('link', { name: '說明中心' })).toBeVisible();
  expect((await navNew.getByRole('link').allInnerTexts()).map((t) => t.trim()).filter(Boolean)).toEqual(['E2E Lab', '首頁', '申請', '公告與維護', '說明中心']);
});

test('unmanaged accounts are listed for adoption', async ({ page }) => {
  await login(page, 'tester');
  await pageOk(page, '/admin/people?tab=accounts');
  await page.getByRole('tab', { name: /未認領/ }).click();
  await expect(page.getByText('alice').first()).toBeVisible();
  await expect(page.getByText('bob').first()).toBeVisible();
});

test('same-name, same-uid accounts are suggested and alice is adopted in bulk', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'tester');
  await pageOk(page, '/admin/people?tab=accounts');
  await page.getByRole('tab', { name: /建議認領/ }).click();
  await expect(page.getByTestId('adopt-group-alice')).toContainText('1001');
  await expect(page.getByTestId('adopt-group-alice')).toContainText('gpu01');
  await expect(page.getByTestId('adopt-group-bob')).toContainText('1002');
  await expect(page.getByTestId('adopt-group-admin')).toHaveCount(0); // RESERVED_USERS
  await page.getByRole('checkbox', { name: '選取 alice' }).check();
  await expect(page.getByTestId('adopt-selection')).toContainText('已選 1 位、1 個主機帳號');
  await page.getByRole('button', { name: '認領所選' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: '認領 1 個帳號' }).click();
  await expect(page.getByText('已認領 1 個主機帳號（1 位人員）').first()).toBeVisible();
  await expect(page.getByTestId('adopt-group-alice')).toHaveCount(0);
  await expect(page.getByTestId('adopt-group-bob')).toBeVisible();

  const host = await api(page.request, 'GET', '/api/hosts/gpu01');
  const alice = host.accounts.find((a: any) => a.username === 'alice');
  expect(alice).toMatchObject({ uid: 1001, managed: true, desired: 'present', person: { username: 'alice' } });
  const people: any[] = await api(page.request, 'GET', '/api/admin/people');
  expect(people.filter((p) => p.username === 'alice')).toMatchObject([{ uid: 1001 }]);
  expect(errors).toEqual([]);
});

test('host health lists gpu01 with its checks', async ({ page }) => {
  await login(page, 'tester');
  await pageOk(page, '/admin/hosts?tab=health'); // the health tab became part of 主機管理
  await expect(page).toHaveURL(/\/admin\/hosts$/);
  // one icon per host: the worst check, the items that need attention in its tooltip / accessible name
  const health = page.getByTestId('host-health-gpu01');
  await expect(health).toHaveAttribute('data-status', 'bad'); // lspci card, no nvidia-smi
  await expect(health).toHaveAttribute('aria-label', /GPU 數量/);
  await health.hover();
  await expect(page.getByRole('tooltip')).toContainText('GPU 數量');
  await expect(page.getByTestId('monitored-gpu01')).toBeVisible(); // monitoring works: no 修復
  const board = await api(page.request, 'GET', '/api/admin/health');
  const checks = board.hosts.find((h: any) => h.host === 'gpu01').checks;
  expect(checks.map((c: any) => c.key)).toEqual(['reachable', 'monitoring', 'collect_age', 'apt', 'reboot_required', 'disk_root',
    'disk_any', 'smart', 'gpu_missing', 'driver_drift', 'os_eol']);
  // the ⋯ menu holds the manual actions
  await page.getByTestId('host-menu-gpu01').click();
  for (const item of ['立即更新資料', '重新安裝監控', '編輯…', '刪除…']) await expect(page.getByRole('menuitem', { name: item })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^安裝\/更新監控$|^收集資料$/ })).toHaveCount(0);
  await pageOk(page, '/hosts/gpu01');
  await expect(page.locator('#spec').getByTestId('health-os_eol')).toHaveAttribute('data-status', 'warn'); // Ubuntu 20.04
});

test('a newcomer registers; the admin creates the account and assigns gpu01 in the UI, no preview', async ({ browser }) => {
  const daveCtx = await browser.newContext();
  const dave = await daveCtx.newPage();
  await login(dave, 'dave');
  await dave.goto('/request'); // the old URL of 申請
  await expect(dave).toHaveURL(/\/apply$/);
  const form = dave.getByTestId('register-form');
  await form.getByLabel('姓名').fill('Dave');
  await form.getByLabel('希望的帳號名稱').fill('dave');
  await form.getByLabel('用途').fill('e2e UI test');
  await form.getByLabel('GPU 張數').fill('1');
  await form.getByLabel('預計使用到').fill(new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10));
  await form.getByRole('button', { name: '送出' }).click();
  await expect(dave.getByTestId('registration-waiting')).toBeVisible();
  await expect(dave.getByTestId('registration-waiting')).toContainText('e2e UI test');
  // home and member-only pages say the registration was received, not 「先登記需求」
  await dave.goto('/');
  await expect(dave.getByTestId('registration-status')).toHaveAttribute('data-state', 'pending');
  await expect(dave.getByTestId('registration-status')).toContainText(/已收到你的申請（\d{4}-\d{2}-\d{2} 送出），等待助教指派/);
  await expect(dave.getByText('先到「申請」填寫需求')).toHaveCount(0);
  await dave.goto('/me');
  await expect(dave.getByTestId('registration-status')).toContainText('等待助教指派');

  await dave.goto('/apply');
  await expect(dave.getByTestId('registration-waiting')).toBeVisible();
  const adminCtx = await browser.newContext();
  const admin = await adminCtx.newPage();
  await login(admin, 'tester');
  await admin.goto('/admin/requests');
  const card = admin.getByRole('listitem').filter({ has: admin.locator('[data-kind="account"]') }).filter({ hasText: 'Dave' });
  await expect(card.getByTestId(/^request-kind-/)).toHaveAttribute('aria-label', '新生登記');
  await card.getByRole('button', { name: /指派/ }).click();
  const panel = card.locator('[data-testid^="assign-panel-"]');
  await expect(panel.getByLabel('帳號名稱', { exact: true })).toHaveValue('dave');
  await panel.getByTestId('assign-host-gpu01').getByRole('checkbox').check();
  await panel.getByRole('button', { name: '建立帳號並指派' }).click();
  const warning = admin.getByRole('alertdialog');
  await expect(warning).toContainText('gpu01：只有 0 張 GPU');
  await warning.getByRole('button', { name: '取消' }).click();
  await expect(panel.getByTestId('assign-host-gpu01').getByRole('checkbox')).toBeChecked();
  await panel.getByRole('button', { name: '建立帳號並指派' }).click();
  await warning.getByRole('button', { name: '仍要指派' }).click();
  await expect(admin.getByText(/已指派 gpu01/).first()).toBeVisible();

  const reqs: any[] = await api(admin.request, 'GET', '/api/admin/requests');
  const req = reqs.find((r) => r.username === 'dave' && r.kind === 'account');
  expect(req.status).toBe('approved');
  const job = await waitForJob(admin.request, req.jobs[0].job_id);
  expect(job.status, job.output ?? '').toBe('ok');
  expect(job.check_output).toBeNull(); // applied without a preview

  expect(dc('exec', '-T', 'gpu01', 'getent', 'passwd', 'dave')).toMatch(/^dave:x:2\d{4}:/); // a lab-wide UID (tester got one in 01 for gpu99)

  const registration = dave.getByRole('region', { name: '首次帳號申請' });
  await expect(registration).toContainText('已開通', { timeout: 30_000 });
  await expect(registration).toContainText('gpu01');
  await dave.reload();
  await expect(registration.getByRole('link', { name: '前往我的帳號' })).toBeVisible();
  // home: a prominent banner while the temp password waits on 我的帳號
  await dave.goto('/');
  await expect(dave.getByTestId('home-temp-password')).toContainText('帳號已開通：請到我的帳號查看臨時密碼');
  await dave.getByTestId('home-temp-password').click();
  await expect(dave).toHaveURL(/\/me$/);
  const pw = dave.getByTestId('temp-password');
  await expect(pw).toBeVisible();
  const password = (await pw.textContent())?.trim() ?? '';
  expect(password.length).toBeGreaterThan(8);
  await expect(dave.getByTestId('temp-password-box')).toContainText('此臨時密碼適用於所有新建的主機帳號；改密碼後各主機各自獨立');
  // 連線: a copyable ssh command per host (the address is the account owner's to see)
  await expect(dave.getByTestId('ssh-gpu01')).toHaveText('ssh dave@gpu01');
  await expect(dave.getByText('~/.ssh/config').first()).toBeVisible();
  await dave.reload(); // still there after a reload…
  await expect(dave.getByTestId('temp-password')).toHaveText(password);
  await dave.getByRole('button', { name: '我已記下' }).click(); // …until acknowledged
  await expect(dave.getByTestId('temp-password')).toHaveCount(0);
  await dave.reload();
  await expect(dave.getByText('我的主機').first()).toBeVisible();
  await expect(dave.getByTestId('temp-password')).toHaveCount(0);
  await dave.goto('/');
  await expect(dave.getByTestId('my-status')).toBeVisible();
  await expect(dave.getByTestId('home-temp-password')).toHaveCount(0);

  // `exists` comes from the collect the runner queues after the users job; it can lag on a busy machine.
  await expect
    .poll(async () => (await api(dave.request, 'GET', '/api/me')).accounts.find((a: any) => a.host === 'gpu01'),
      { timeout: 90_000, intervals: [3_000] })
    .toMatchObject({ username: 'dave', exists: true });
});

// Remote power control was removed: its page, endpoints and fields are gone; old bookmarks land somewhere sensible.
test('no remote power control; old URLs redirect into the new sections', async ({ page }) => {
  const errors = trackErrors(page);
  await login(page, 'tester');
  const moved: [string, RegExp][] = [
    ['/gpus', /\/hosts$/],
    ['/gpus?idle=1', /\/hosts\?free=1$/],
    ['/disk', /\/hosts$/],
    ['/usage', /\/hosts$/],
    ['/usage?tab=gpu&idle=1', /\/hosts\?free=1$/],
    ['/usage?tab=cpu', /\/hosts$/],
    ['/usage?tab=disk', /\/hosts$/],
    ['/usage?tab=monthly&month=2026-08', /\/hosts\?tab=stats&month=2026-08$/],
    ['/reports/gpu-monthly?month=2026-08', /\/hosts\?month=2026-08&tab=stats$/],
    ['/calendar', /\/announcements\?tab=calendar$/],
    ['/health', /\/admin\/hosts$/],
    ['/admin/hosts?tab=health', /\/admin\/hosts$/],
    ['/guide', /\/help$/],
    ['/request', /\/apply$/],
    ['/hosts/gpu01?tab=users', /\/hosts\/gpu01#users$/],
    ['/admin/accounts?tab=drift', /\/admin\/people\?tab=accounts&view=drift$/],
    ['/admin/jobs', /\/admin\/ops\?tab=jobs$/],
    ['/admin/announcements?date=2026-10-05', /\/admin\/ops\?date=2026-10-05&tab=announcements$/],
    ['/admin/guide', /\/admin\/ops\?tab=guide$/],
    ['/admin/audit', /\/admin\/ops\?tab=audit$/],
    ['/admin/power', /\/admin\/hosts$/],
  ];
  for (const [from, to] of moved) {
    await pageOk(page, from);
    await expect(page, from).toHaveURL(to);
  }
  await expect(page.locator('#main')).not.toContainText('BMC'); // the host form has no IPMI fields
  const headers = { Origin: BASE_URL, 'X-CSRF-Token': await csrf(page.request) };
  for (const [method, url] of [['GET', '/api/admin/power'], ['POST', '/api/admin/power'], ['POST', '/api/admin/bmc-check'],
    ['POST', '/api/admin/hosts/gpu01/bmc-check']]) {
    expect((await page.request.fetch(url, { method, headers })).status(), url).toBe(404);
  }
  const plan = { title: 'e2e', body: 'e2e', starts_at: null, ends_at: null, shutdown: { hosts: ['gpu01'], at: new Date(Date.now() + 86_400_000).toISOString() } };
  const refused = await page.request.post('/api/admin/announcements', { headers, data: plan });
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toContain('排程關機請到主機管理選取主機後設定');
  expect(errors).toEqual([]);
});

// Every route renders real API data without crashing — catches front/back contract drift.
test('every page renders for an admin and a member', async ({ browser }) => {
  const adminPage = await (await browser.newContext()).newPage();
  const adminErrors = trackErrors(adminPage);
  await login(adminPage, 'tester');
  const people: any[] = await api(adminPage.request, 'GET', '/api/admin/people');
  const jobs: any[] = await api(adminPage.request, 'GET', '/api/admin/jobs');
  const member = ['/', '/hosts', '/hosts?view=table', '/hosts?free=1', '/hosts?tab=stats', '/hosts?tab=stats&month=2026-08', '/hosts/gpu01',
    '/apply', '/me', '/announcements', '/announcements?tab=calendar', '/help'];
  const adminOnly = [
    '/admin/requests', '/admin/people', '/admin/people?tab=accounts', '/admin/people?tab=accounts&view=drift',
    '/admin/people?tab=accounts&view=uid', '/admin/people?tab=accounts&view=idle', '/admin/people?tab=accounts&view=unmanaged',
    '/admin/people?tab=accounts&view=suggest', `/admin/people/${people[0].id}`, '/admin/hosts',
    '/admin/ops', '/admin/ops?tab=announcements', '/admin/ops?tab=announcements&date=2026-10-05', '/admin/ops?tab=guide',
    '/admin/ops?tab=audit', `/admin/jobs/${jobs[0].id}`,
  ];
  for (const path of [...member, ...adminOnly]) await pageOk(adminPage, path);
  expect(adminErrors).toEqual([]);

  const davePage = await (await browser.newContext()).newPage();
  const daveErrors = trackErrors(davePage);
  await login(davePage, 'dave');
  for (const path of member) await pageOk(davePage, path);
  expect(daveErrors).toEqual([]);
});

test('admin edits the new-member guide and a member reads it; the calendar feed is subscribable', async ({ browser }) => {
  const admin = await (await browser.newContext()).newPage();
  const adminErrors = trackErrors(admin);
  await login(admin, 'tester');
  const marker = `e2e 指南 ${Date.now()}`;
  await pageOk(admin, '/admin/ops?tab=guide');
  await admin.getByLabel('Markdown').first().fill(
    `# ${marker}\n\n歡迎來到 {{site_name}}。\n\n## 找空卡\n\n\`\`\`bash\nnvidia-smi\n\`\`\`\n\n<img src=x onerror="window.__pwned=1">\n\n[x](javascript:window.__pwned=1)\n`);
  // one panel: the corner toggle swaps the source for the page as /guide renders it (placeholders filled), and back
  const toggle = admin.getByRole('button', { name: '預覽', exact: true }).first();
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(admin.getByTestId('guide-preview')).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-pressed', 'true');
  const preview = admin.getByTestId('guide-preview');
  await expect(preview.getByRole('heading', { level: 1, name: marker })).toBeVisible();
  await expect(preview).toContainText('歡迎來到 E2E Lab。');
  await expect(admin.getByLabel('Markdown')).toHaveCount(1); // only the members' source is still shown
  await toggle.press('Enter'); // keyboard works too
  await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  await expect(preview).toHaveCount(0);
  await expect(admin.getByLabel('Markdown').first()).toHaveValue(new RegExp(`^# ${marker}\\n\\n歡迎來到 \\{\\{site_name\\}\\}。`)); // the edit survived
  await admin.getByRole('button', { name: '儲存', exact: true }).click();
  await expect(admin.getByText('已儲存說明中心').first()).toBeVisible();
  const audit = await api(admin.request, 'GET', '/api/admin/audit');
  expect(audit.rows[0]).toMatchObject({ actor: 'tester', action: 'guide_update', target: 'page/guide', detail: { default: false } });
  expect(adminErrors).toEqual([]);

  const dave = await (await browser.newContext()).newPage();
  const daveErrors = trackErrors(dave);
  await login(dave, 'dave');
  await pageOk(dave, '/me');
  await dave.locator('[data-sidebar="sidebar"]').getByRole('link', { name: '說明中心' }).click();
  await expect(dave).toHaveURL(/\/help$/);
  await expect(dave.locator('main h1').first()).toHaveText('說明中心');
  const guide = dave.getByTestId('guide');
  await expect(guide).toContainText(marker);
  await expect(guide).toContainText('歡迎來到 E2E Lab。');
  await expect(guide.locator('h2#找空卡')).toBeVisible();
  await expect(guide.getByRole('button', { name: '複製程式碼' })).toBeVisible();
  await expect(guide.locator('img, script, a[href^="javascript"]')).toHaveCount(0); // raw HTML and script links are not rendered
  expect(await dave.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
  const denied = await dave.request.put('/api/admin/guide', {
    headers: { Origin: BASE_URL, 'X-CSRF-Token': await csrf(dave.request) }, data: { source: 'x' },
  });
  expect(denied.status()).toBe(403);

  // the calendar lists this month's announcements; its iCal URL works without a session (calendar apps send no cookie)
  await pageOk(dave, '/announcements?tab=calendar');
  await expect(dave.getByText('訂閱到行事曆')).toBeVisible();
  const cal = await api(dave.request, 'GET', '/api/calendar');
  expect(cal.subscribe_url).toMatch(/^http:\/\/localhost:8080\/api\/calendar\.ics\?token=\d+\.[0-9a-f]{32}$/);
  const anon = await browser.newContext();
  expect((await anon.request.get('/api/calendar.ics')).status()).toBe(401);
  const feed = await anon.request.get(cal.subscribe_url);
  expect(feed.status()).toBe(200);
  expect(feed.headers()['content-type']).toBe('text/calendar; charset=utf-8');
  const ics = await feed.text();
  expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')).toBe(true);
  expect(ics).not.toContain('UID:shutdown-'); // scheduled shutdowns are gone
  expect(daveErrors).toEqual([]);
});

test('the sections fit a 375 px phone screen', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
  await login(page, 'tester');
  // the guide with a long code line (no wrapping in <pre>): it scrolls inside its box, never the page
  const long = `ssh -o StrictHostKeyChecking=accept-new -L 8888:localhost:8888 -J jump@bastion.example.org ${'x'.repeat(120)}@gpu01`;
  const guide = await api(page.request, 'GET', '/api/admin/guide');
  await api(page.request, 'PUT', '/api/admin/guide', { source: `${guide.source}\n\n1. 一行很長的指令：\n\n   \`\`\`bash\n   ${long}\n   \`\`\`\n` });
  await pageOk(page, '/help');
  await expect(page.getByTestId('guide')).toContainText('x'.repeat(120));
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), '/help').toBeLessThanOrEqual(0);
  await api(page.request, 'PUT', '/api/admin/guide', { source: guide.source });
  // the host list turns into cards
  await pageOk(page, '/hosts');
  await expect(page.getByTestId('host-card-gpu01')).toBeVisible();
  for (const path of ['/', '/help', '/hosts', '/hosts?view=table', '/hosts?tab=stats', '/hosts/gpu01', '/apply', '/me',
    '/announcements?tab=calendar', '/admin/hosts', '/admin/requests', '/admin/people', '/admin/ops?tab=guide', '/admin/ops?tab=jobs',
    '/admin/people?tab=accounts']) {
    await pageOk(page, path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), path).toBeLessThanOrEqual(0);
  }
});
