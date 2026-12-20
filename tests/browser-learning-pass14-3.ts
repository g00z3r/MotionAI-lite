// Pass 14.3 browser walkthrough: contextual learning guidance in Today.
// Run after `npm run build`: node --import tsx tests/browser-learning-pass14-3.ts
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { instant } from '../shared/calendarTime';

const PLAYWRIGHT_PATH =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if ((await fetch(`${url}/api/health`)).ok) return; } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

async function callService<T>(baseUrl: string, method: string, body: unknown, semesterId?: string): Promise<T> {
  const res = await fetch(`${baseUrl}/api/services/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(semesterId ? { 'X-Semester-Id': semesterId } : {}) },
    body: JSON.stringify(body)
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(`${method} failed: ${JSON.stringify(json)}`);
  return json.data as T;
}

const overflow = (page: any) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

async function run() {
  const dir = await mkdtemp(join(tmpdir(), 'motion-browser-pass14-3-'));
  const port = 4194;
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(port), DB_PATH: join(dir, 'db.json'), UPLOAD_DIR: join(dir, 'uploads'), SERVE_DIST: '1' },
    stdio: 'pipe'
  });
  const { chromium } = await import(PLAYWRIGHT_PATH);
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const watch = (page: any) => {
    page.on('console', (msg: { type: () => string; text: () => string }) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err: unknown) => pageErrors.push(String(err)));
  };

  try {
    await waitForServer(url);
    let ctx = await callService<any>(url, 'getStudentContext', {});
    const zone = ctx.profile.timezone;
    // Monday evening after Calculus and Data Structures lectures in the demo semester.
    await callService(url, 'setSimulatedClock', { now: new Date(instant('2026-10-19', 17 * 60, zone)).toISOString() });
    ctx = await callService<any>(url, 'getStudentContext', {});
    const semId = ctx.semester.id;
    const guidance = await callService<any>(url, 'getLearningGuidance', {}, semId);
    const standalone = guidance.items.filter((item: any) => !item.attachedSessionId);
    assert.ok(standalone.length >= 2 && standalone.length <= 3, `expected 2–3 standalone suggestions, got ${standalone.length}`);
    const sessionsBefore = JSON.stringify(ctx.sessions);

    // ---------------------------------------------------------------- mobile (read-only layout)
    const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const m = await mobile.newPage();
    watch(m);
    await m.goto(url, { waitUntil: 'networkidle' });
    const mSection = m.locator('.learning-guidance');
    await mSection.waitFor({ state: 'visible' });
    assert.equal(await mSection.locator('.learning-item').count(), standalone.length);
    for (const button of await mSection.locator('.learning-actions button').all()) {
      const box = await button.boundingBox();
      assert.ok(box && box.height >= 33, `mobile touch target height ${box?.height}`);
    }
    assert.equal(await overflow(m), false, 'no horizontal overflow on mobile Today');
    await m.screenshot({ path: join(dir, 'mobile-today.png'), fullPage: true });
    await mobile.close();

    // ---------------------------------------------------------------- desktop interactions
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await desktop.newPage();
    watch(page);
    await page.goto(url, { waitUntil: 'networkidle' });
    const section = page.locator('.learning-guidance');
    await section.waitFor({ state: 'visible' });
    assert.equal(await section.getByRole('heading', { name: 'Worth a few minutes' }).count(), 1);
    assert.equal(await section.locator('.learning-item').count(), standalone.length);
    assert.equal(await page.locator('text=/streak|badge|points/i').count(), 0, 'no gamification');

    const addable = standalone.find((item: any) => item.kind !== 'assignment-checkin');
    assert.ok(addable, 'expected a suggestion that can become study time');
    const first = standalone.find((item: any) => item !== addable);
    const row = (title: string) => section.locator('.learning-item', { hasText: title });

    // Later hides it; Undo restores it.
    await row(first.title).getByRole('button', { name: 'Later' }).click();
    await row(first.title).waitFor({ state: 'detached' });
    await page.locator('.undo-button').click();
    await row(first.title).waitFor({ state: 'visible' });

    // Done records the response without touching study.
    await row(first.title).getByRole('button', { name: 'Done' }).click();
    await row(first.title).waitFor({ state: 'detached' });
    ctx = await callService<any>(url, 'getStudentContext', {});
    assert.equal(JSON.stringify(ctx.sessions), sessionsBefore, 'Done never changes sessions');
    assert.equal(ctx.learningResponses.at(-1).action, 'done');

    // Add to calendar opens a prefilled dedicated block; after saving, the suggestion moves inside the block.
    const checkin = standalone.find((item: any) => item.kind === 'assignment-checkin' && item !== first);
    if (checkin) {
      await row(checkin.title).getByRole('button', { name: "Update what's left" }).click();
      await page.locator('dialog[open]').waitFor({ state: 'visible' });
      await page.getByRole('button', { name: 'Close' }).click();
      await page.locator('dialog[open]').waitFor({ state: 'detached' });
    }
    const second = addable;
    await row(second.title).getByRole('button', { name: 'Add to calendar' }).click();
    const dialog = page.locator('dialog[open]');
    await dialog.waitFor({ state: 'visible' });
    assert.equal(await dialog.locator('input[name="block-kind"][value="dedicated"]').isChecked(), true);
    assert.equal(await dialog.locator('select').first().inputValue(), second.courseId);
    assert.equal(await dialog.getByLabel('Label (optional)').inputValue(), second.title);
    await dialog.getByRole('button', { name: 'Add study block' }).click();
    await dialog.waitFor({ state: 'detached' });
    await row(second.title).waitFor({ state: 'detached' });
    const focus = page.locator('.entry-focus').first();
    await focus.waitFor({ state: 'visible' });
    assert.match(await focus.innerText(), /^Focus: /);
    ctx = await callService<any>(url, 'getStudentContext', {});
    assert.equal(ctx.sessions.length, JSON.parse(sessionsBefore).length + 1, 'only the student-requested block was added');

    // The focus line also appears in the block details.
    await page.locator('.agenda-entry', { has: page.locator('.entry-focus') }).first().click();
    await page.locator('dialog[open] .block-focus').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close' }).click();

    // Not useful (×) removes a suggestion.
    const remaining = await section.locator('.learning-item').count();
    if (remaining > 0) {
      await section.locator('.learning-dismiss').first().click();
      await page.waitForFunction((n: number) => document.querySelectorAll('.learning-item').length === n - 1, remaining);
    }
    assert.equal(await overflow(page), false, 'no horizontal overflow on desktop Today');
    await page.screenshot({ path: join(dir, 'desktop-today.png'), fullPage: true });

    // Calendar shows no extra entries created by guidance.
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    const studyBlocks = await page.locator('[data-motion-id^="study:"]').count();
    const todaySessions = ctx.sessions.filter((s: any) => s.date === ctx.today && s.mode === 'timed' && s.status !== 'missed').length;
    assert.ok(studyBlocks <= todaySessions, `calendar shows ${studyBlocks} study blocks for ${todaySessions} sessions`);
    await desktop.close();

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('PASS: Pass 14.3 Today guidance at 1440x900 and 390x844 — Later/Undo, Done, Add to calendar prefill with focus inside the block, Not useful, no calendar clutter, 0 errors, 0 overflow.');
  } finally {
    await browser.close();
    server.kill();
    await rm(dir, { recursive: true, force: true });
  }
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
