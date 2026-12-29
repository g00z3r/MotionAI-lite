import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { instant } from '../shared/calendarTime';
import { calendarDay } from '../shared/academicCalendar';
import { displayCourseCode } from '../shared/courseIdentity';

const PLAYWRIGHT_PATH =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

async function callService<T>(baseUrl: string, method: string, body: unknown, semesterId?: string): Promise<T> {
  const res = await fetch(`${baseUrl}/api/services/${method}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(semesterId ? { 'X-Semester-Id': semesterId } : {})
    },
    body: JSON.stringify(body)
  });
  const json = await res.json();
  if (!res.ok || json.error) throw new Error(`${method} failed: ${JSON.stringify(json)}`);
  return json.data as T;
}

async function run() {
  const dir = await mkdtemp(join(tmpdir(), 'motion-browser-pass14-2-'));
  const port = 4193;
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: {
      ...process.env,
      PORT: String(port),
      DB_PATH: join(dir, 'db.json'),
      UPLOAD_DIR: join(dir, 'uploads'),
      SERVE_DIST: '1'
    },
    stdio: 'pipe'
  });

  const { chromium } = await import(PLAYWRIGHT_PATH);
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    await waitForServer(url);

    // Seed explicit shortest provisional blocks (15m and 30m) + dense simultaneous overlap on today & tomorrow
    const ctx = await callService<any>(url, 'getStudentContext', {});
    const zone = ctx.profile.timezone;
    const semId = ctx.semester.id;
    const today = ctx.today;
    const course0 = ctx.courses[0].id;
    const course1 = ctx.courses[1].id;

    // 15-minute provisional study block at 08:00-08:15 today
    const short15 = await callService<any>(url, 'createStudyBlock', {
      date: today,
      start: new Date(instant(today, 8 * 60, zone)).toISOString(),
      end: new Date(instant(today, 8 * 60 + 15, zone)).toISOString(),
      blockKind: 'dedicated',
      courseId: course0,
      title: 'Quick 15m review',
      reserved: false
    }, semId);
    const short15Id = short15.created[0].id;

    // 30-minute provisional study block at 08:30-09:00 today
    const short30 = await callService<any>(url, 'createStudyBlock', {
      date: today,
      start: new Date(instant(today, 8 * 60 + 30, zone)).toISOString(),
      end: new Date(instant(today, 9 * 60, zone)).toISOString(),
      blockKind: 'dedicated',
      courseId: course1,
      title: '30m problem drill',
      reserved: false
    }, semId);
    const short30Id = short30.created[0].id;

    // Optional office hours at 08:30-09:30 to create a valid dense 2-lane overlap with the 30m study block
    await callService<any>(url, 'saveAcademicActivity', {
      activity: {
        courseId: course1,
        kind: 'officeHours',
        title: 'TA office hours',
        confirmed: true,
        optional: true,
        schedule: { startDate: today, endDate: today, weekdays: [1], startTime: '08:30', endTime: '09:30' }
      }
    }, semId);
    // Unrelated commitment at 19:00-19:30 to confirm user-placed 08:00-08:15 block stays rock-solid
    await callService<any>(url, 'addCommitment', {
      title: 'Club meeting',
      start: new Date(instant(today, 19 * 60, zone)).toISOString(),
      end: new Date(instant(today, 19 * 60 + 30, zone)).toISOString(),
      category: 'personal'
    }, semId);

    // =========================================================================
    // 1. DESKTOP WALKTHROUGH (1440x900)
    // =========================================================================
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err: unknown) => pageErrors.push(String(err)));

    await page.goto(url, { waitUntil: 'networkidle' });

    // 1a. Verify simplified Settings planning controls (no legacy 3-way radio cards)
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.locator('.planning-toggles').waitFor({ state: 'visible' });
    const legacyModeRadios = await page.locator('input[name="planning-mode"]').count();
    assert.equal(legacyModeRadios, 0, 'Legacy 3-way planning-mode radios must be removed from Settings');
    const autoCheckbox = page.getByLabel('Suggest study blocks on my calendar');
    const todayCheckbox = page.getByLabel(/Show unscheduled recommendations in Today/i);
    assert.equal(await autoCheckbox.isChecked(), true, 'Auto-scheduling must be ON by default');
    await page.locator('summary', { hasText: 'Study pace and Today suggestions' }).click();
    assert.equal(await todayCheckbox.isChecked(), false, 'Unscheduled Today recommendations start optional/off');

    // Enable optional Today recommendations, save, and verify Today renders them cleanly
    await todayCheckbox.check();
    await page.getByRole('button', { name: 'Save preferences' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.locator('.today-unscheduled-row').first().waitFor({ state: 'visible' });
    const todayRecCount = await page.locator('.today-unscheduled-row').count();
    assert.ok(todayRecCount >= 1, 'Expected unscheduled Today recommendations when enabled');

    // 1b. Navigate to Calendar Week view and test shortest (15m) + overlapping (30m) blocks
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });

    const block15Week = page.locator(`[data-motion-id="study:${short15Id}"]`);
    await block15Week.waitFor({ state: 'visible' });
    await block15Week.scrollIntoViewIfNeeded();
    assert.match(await block15Week.locator('.time-event-body strong').innerText(),
      new RegExp('^' + displayCourseCode(ctx.courses[0].code)));

    // Verify 15m block in Week view has adaptive density, accessible resize handle, non-overlapping controls, and is draggable
    const b15Rect = await block15Week.boundingBox();
    const b15BodyRect = await block15Week.locator('.time-event-body').boundingBox();
    const b15ResizeRect = await block15Week.locator('.resize-event').boundingBox();
    const b15ConfirmRect = await block15Week.locator('.provisional-confirm').boundingBox();
    const b15ChangeRect = await block15Week.locator('.provisional-change').boundingBox();
    assert.ok(b15Rect && b15BodyRect && b15ResizeRect && b15ConfirmRect && b15ChangeRect, 'All controls on 15m block in Week view must render');
    assert.ok(b15BodyRect.width >= 20, `15m block body text must remain visible (got ${b15BodyRect.width}px)`);
    assert.ok(b15BodyRect.x + b15BodyRect.width <= b15ChangeRect.x + 1, 'Controls must not overlap block body text');
    assert.ok(b15ConfirmRect.x + b15ConfirmRect.width <= b15Rect.x + b15Rect.width + 1, 'Confirm button must stay inside block right bound');
    assert.ok(b15ConfirmRect.y + b15ConfirmRect.height <= b15Rect.y + b15Rect.height + 2, 'Confirm button must stay inside block vertical bound');
    assert.ok(b15ResizeRect.height >= 9, `Resize handle must have enlarged hit area (>=9px, got ${b15ResizeRect.height}px)`);
    assert.equal(await block15Week.locator('.time-event-body').getAttribute('draggable'), 'true', '15m block must remain draggable');

    // Test Change menu on the 15m block in Week view
    await block15Week.locator('.provisional-change').click();
    const menu15 = page.locator('.provisional-menu');
    await menu15.waitFor({ state: 'visible' });
    const menu15Box = await menu15.boundingBox();
    assert.ok(menu15Box && menu15Box.x >= 0, 'Change menu on Monday column must not clip off left viewport edge');
    await menu15.locator('.provisional-menu-item:not(.is-dismiss)').first().click();
    await page.waitForTimeout(300);

    // Test Confirm + Undo on the 15m block in Week view
    await block15Week.locator('.provisional-confirm').click();
    await page.locator(`.time-event.is-confirmed[data-motion-id="study:${short15Id}"]`).waitFor({ state: 'visible' });
    await page.locator('.undo-button').click();
    await page.locator(`.time-event.is-provisional[data-motion-id="study:${short15Id}"]`).waitFor({ state: 'visible' });

    // Enable Optional sessions in Display menu so the 2-lane overlap with 30m study block renders
    await page.locator('.filter-menu summary').click();
    await page.getByLabel('Optional sessions').check();
    await page.keyboard.press('Escape');

    // Verify dense 2-lane overlapping 30m block in Week view remains selectable, resizable & opens EventDetails with Change task
    const block30Week = page.locator(`[data-motion-id="study:${short30Id}"]`);
    await block30Week.waitFor({ state: 'visible' });
    assert.match(await block30Week.locator('.time-event-body strong').innerText(),
      new RegExp('^' + displayCourseCode(ctx.courses[1].code)));
    assert.ok((await block30Week.locator('.resize-event').count()) === 1, 'Dense overlapping 30m block must retain resize handle');
    await block30Week.locator('.time-event-body').click();
    await page.locator('dialog[open]').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Change task' }).click();
    await page.locator('dialog[open] .recommendation-item').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Close' }).click();

    // 1c. Switch to Day view and verify 15m block controls, resize handle, and chronological scale
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    const block15Day = page.locator(`[data-motion-id="study:${short15Id}"]`);
    await block15Day.waitFor({ state: 'visible' });
    await block15Day.scrollIntoViewIfNeeded();
    const day15Rect = await block15Day.boundingBox();
    assert.ok(day15Rect && day15Rect.height <= 24, `15m block must not distort chronological scale (height=${day15Rect?.height})`);
    assert.ok((await block15Day.locator('.resize-event').count()) === 1, '15m block in Day view must have resize handle');
    assert.ok((await block15Day.locator('.provisional-confirm').count()) === 1, '15m block in Day view must have confirm control');
    assert.ok((await block15Day.locator('.provisional-change').count()) === 1, '15m block in Day view must have Change control');

    // Test Move / resize accessible editing on the 15m block -> resize from 15m to 30m (08:00-08:30, flush before 08:30 block)
    await block15Day.locator('.resize-event').click();
    await page.locator('dialog[open]').waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Move / resize' }).click();
    const durationInput = page.locator('dialog[open] input[name="duration"]');
    await durationInput.fill('30');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await page.waitForTimeout(350);
    const resizedBox = await block15Day.boundingBox();
    assert.ok(resizedBox && resizedBox.height >= 25, `Expected resized 30m block height >=25px, got ${resizedBox?.height}`);

    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(desktopOverflow, false, 'Expected zero horizontal overflow on desktop');
    const beforeDayOff = await callService<any>(url, 'getStudentContext', {});
    await page.getByRole('button', { name: 'Take a day off', exact: true }).click();
    await page.getByRole('button', { name: 'Review day off', exact: true }).click();
    const confirmDay = page.getByRole('button', { name: 'Confirm day off', exact: true });
    await confirmDay.waitFor();
    assert.deepEqual(await callService<any>(url, 'getStudentContext', {}), beforeDayOff);
    await confirmDay.click();
    await page.getByText('Day off and study changes saved.', { exact:true }).waitFor();
    const afterDayOff = await callService<any>(url, 'getStudentContext', {});
    assert.deepEqual(afterDayOff.studyDaysOff, [calendarDay(today, 1)]);
    assert.deepEqual(afterDayOff.commitments, beforeDayOff.commitments);

    await context.close();

    // =========================================================================
    // 2. MOBILE WALKTHROUGH (390x844)
    // =========================================================================
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('console', (msg: { type: () => string; text: () => string }) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    mobilePage.on('pageerror', (err: unknown) => pageErrors.push(String(err)));

    await mobilePage.goto(url, { waitUntil: 'networkidle' });
    await mobilePage.getByRole('button', { name: 'Calendar', exact: true }).click();

    // Switch to Day view on mobile (390px) and verify overlapping dense 30m block is usable with zero overflow
    await mobilePage.getByRole('button', { name: 'Day', exact: true }).click();
    const mobileBlock30 = mobilePage.locator(`[data-motion-id="study:${short30Id}"]`);
    await mobileBlock30.waitFor({ state: 'visible' });
    await mobileBlock30.scrollIntoViewIfNeeded();
    const m30Box = await mobileBlock30.boundingBox();
    assert.ok(m30Box && m30Box.height >= 24 && m30Box.height <= 32, `Mobile 30m block height=${m30Box?.height}`);
    await mobileBlock30.locator('.time-event-body').click();
    await mobilePage.locator('dialog[open]').waitFor({ state: 'visible' });
    await mobilePage.getByRole('button', { name: 'Confirm session' }).click();
    await mobilePage.waitForTimeout(300);
    await mobilePage.locator(`.time-event.is-confirmed[data-motion-id="study:${short30Id}"]`).waitFor({ state: 'visible' });

    const mobileDayOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(mobileDayOverflow, false, 'Expected zero horizontal overflow on mobile Day view (390px)');

    // Check Week view on mobile (390px) stays inside scroll container without page overflow
    await mobilePage.getByRole('button', { name: 'Week', exact: true }).click();
    await mobilePage.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });
    const mobileWeekOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(mobileWeekOverflow, false, 'Expected zero horizontal overflow on mobile Week view (390px)');

    await mobileContext.close();

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('PASS: Pass 14.2 desktop (1440x900) and mobile (390x844) responsive calendar, shortest blocks (15m/30m), dense overlap, simplified Settings, and Today recommendations walkthroughs.');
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
