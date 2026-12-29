import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSeed } from '../server/core/seed';
import type { StudentContext } from '../shared/types';

const playwrightPath =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const { chromium } = await import(playwrightPath);
const dir = await mkdtemp(join(tmpdir(), 'motion-simplicity-browser-'));
const dbPath = join(dir, 'db.json');
const url = 'http://127.0.0.1:3498';
const seed = createSeed();
seed.today = '2026-10-19';
seed.semester.label = 'Fall 2026 — Faculty of Humanities and Interdisciplinary Studies';
seed.courses[0].name = 'Calculus for Science and Interdisciplinary Applications';
seed.sessions = [];
seed.logs = [];
seed.proposals = [];
seed.availability = [];
seed.commitments = [];
seed.academicActivities = [];
seed.assessments = [{
  id: 'browser-paper', courseId: seed.courses[0].id, title: 'Research paper', dueDate: '2026-10-21',
  weightPercent: 20, gradePercent: null, estimatedStudyMinutes: 150
}];
await writeFile(dbPath, JSON.stringify(seed));
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: { ...process.env, PORT: '3498', DB_PATH: dbPath, UPLOAD_DIR: join(dir, 'uploads') },
  stdio: 'ignore'
});

async function service<T>(name: string, input: object = {}): Promise<T> {
  const response = await fetch(url + '/api/services/' + name, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input)
  });
  const result = await response.json() as { data: T };
  assert.ok(response.ok, JSON.stringify(result));
  return result.data;
}

try {
  for (let i = 0; i < 60; i++) {
    if (await fetch(url + '/api/health').then(response => response.ok).catch(() => false)) break;
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  const browser = await chromium.launch({
    headless: true, executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  });
  const errors: string[] = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on('pageerror', (error: Error) => errors.push(error.message));
    await page.goto(url);
    const dialog = page.locator('dialog[open]');
    const quick = async (query: string) => {
      await page.keyboard.press('Control+k');
      await dialog.getByRole('searchbox').fill(query);
    };

    const mainNav = page.getByRole('navigation', { name: 'Main navigation' });
    await page.locator('.today-page').waitFor();
    assert.equal(await mainNav.getByRole('button', { name: 'Today', exact: true }).getAttribute('aria-current'), 'page');

    const fitDeadline = async () => {
      await page.locator('.deadline-row time').first().waitFor();
      const fit = await page.locator('.deadline-row time').first().evaluate((date: HTMLElement) => {
        const row = date.closest('button')!.getBoundingClientRect();
        const range = document.createRange();
        range.selectNodeContents(date);
        return Array.from(range.getClientRects()).every(rect => rect.left >= row.left && rect.right <= row.right + 1);
      });
      assert.equal(fit, true, 'The entire deadline date fits in its row');
    };
    const auditDir = process.env.MOTION_UI_AUDIT_DIR;
    for (const [width, theme] of [[1440, 'original'], [1080, 'dark'], [390, 'light']] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate((appearance: string) => localStorage.setItem('motion-appearance', appearance), theme);
      await page.reload();
      await fitDeadline();
      const [schedule, deadlines] = await Promise.all([
        page.locator('.today-schedule').boundingBox(), page.locator('.deadlines-section').boundingBox()
      ]);
      assert.ok(schedule && deadlines);
      assert.equal(width > 1050 ? deadlines.x >= schedule.x + schedule.width : deadlines.y >= schedule.y + schedule.height, true);
      if (theme === 'dark') {
        assert.equal(await page.locator('.deadlines-section').evaluate((surface: HTMLElement) => getComputedStyle(surface).boxShadow), 'none');
      }
      if (auditDir) await page.screenshot({ path: join(auditDir, `today-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => { document.documentElement.style.zoom = '1.5'; });
    await fitDeadline();
    await page.evaluate(() => { document.documentElement.style.zoom = ''; localStorage.removeItem('motion-appearance'); });
    await page.reload();
    await page.locator('.today-schedule').getByRole('button', { name: 'Open calendar' }).click();
    await page.locator('.planner-sidebar').waitFor();
    assert.equal(await mainNav.getByRole('button', { name: 'Calendar', exact: true }).getAttribute('aria-current'), 'page');
    if (auditDir) {
      await page.locator('.study-preview').first().waitFor();
      await page.screenshot({ path: join(auditDir, 'calendar-with-entries.png') });
    }
    const dateNavigator = page.getByRole('region', { name: 'Date navigator' });
    const initialRange = await page.locator('.calendar-range').textContent();
    const previousWeek = page.getByRole('button', { name: 'Previous week', exact: true });
    const nextWeek = page.getByRole('button', { name: 'Next week', exact: true });
    const today = page.locator('.planner-navigation').getByRole('button', { name: 'Today', exact: true });
    for (let i = 0; i < 4; i++) await previousWeek.click();
    assert.match(await page.locator('.calendar-period-copy h2').textContent(), /September/);
    const nextPoint = await nextWeek.boundingBox();
    assert.ok(nextPoint);
    for (let i = 0; i < 4; i++) {
      await page.mouse.click(nextPoint.x + nextPoint.width / 2, nextPoint.y + nextPoint.height / 2);
      assert.deepEqual(await nextWeek.boundingBox(), nextPoint, 'The week arrow stays in place as dates change');
    }
    assert.equal(await page.locator('.calendar-range').textContent(), initialRange);
    await page.locator('.calendar-grid-scroll').evaluate((element: HTMLElement) => { element.scrollTop = 0; });
    await today.click();
    assert.equal(await page.locator('.time-date[data-selected="true"] button').getAttribute('aria-current'), 'date');
    assert.ok(await page.locator('.calendar-grid-scroll').evaluate((element: HTMLElement) => element.scrollTop) > 0);

    const expand = page.getByRole('button', { name: 'Expand navigation' });
    const toggleBox = await expand.boundingBox();
    assert.ok(toggleBox);
    await expand.click();
    const collapse = page.getByRole('button', { name: 'Collapse navigation' });
    assert.deepEqual(await collapse.boundingBox(), toggleBox, 'The sidebar toggle keeps its position');
    assert.equal(await collapse.evaluate((button: HTMLElement) => button === document.activeElement), true);
    assert.equal(await mainNav.getByText('Connections', { exact: true }).isVisible(), true);
    await page.reload();
    await page.getByRole('button', { name: 'Collapse navigation' }).click();
    assert.equal(await mainNav.getByText('Connections', { exact: true }).isVisible(), false);

    const semester = page.getByRole('button', { name: 'Active semester', exact: true });
    const selectorAligned = await semester.evaluate((button: HTMLElement) => {
      const icon = button.querySelector('.disclosure-chevron')!.getBoundingClientRect();
      const parent = button.getBoundingClientRect();
      return icon.right < parent.right && Math.abs(icon.y + icon.height / 2 - parent.y - parent.height / 2) < 1;
    });
    assert.equal(selectorAligned, true, 'The semester chevron is centered and keeps its space');
    await semester.click();
    const semesterSearch = dialog.getByRole('searchbox', { name: 'Find a semester' });
    await semesterSearch.waitFor();
    assert.equal(await semesterSearch.evaluate((input: HTMLInputElement) => document.activeElement === input), true);
    await semesterSearch.fill('no matching semester phrase');
    await dialog.getByText('No matching semesters.').waitFor();
    await semesterSearch.clear();
    assert.equal(await dialog.locator('.semester-option[aria-current]').count(), 1);
    await dialog.getByRole('button', { name: 'New semester', exact: true }).click();
    await dialog.getByRole('heading', { name: 'Start a new semester' }).waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await semester.evaluate((button: HTMLElement) => document.activeElement === button), true);

    await mainNav.getByRole('button', { name: 'Calendar', exact: true }).click();
    await dateNavigator.getByRole('button', { name: 'Next month in date navigator' }).click();
    assert.equal(await page.locator('.calendar-range').textContent(), initialRange, 'Browsing the mini calendar keeps the visible week');
    await dateNavigator.getByRole('button', { name: 'Sunday, November 1, 2026' }).click();
    assert.notEqual(await page.locator('.calendar-range').textContent(), initialRange, 'Choosing a date changes the visible week');
    await page.locator('.planner-navigation').getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByRole('button', { name: 'Quick actions', exact: true }).click();
    await dialog.getByRole('searchbox').waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
    await page.locator('.study-preview').first().waitFor();
    assert.equal((await service<StudentContext>('getStudentContext')).sessions.length, 0);
    const pxPerHour = await page.locator('.time-calendar').evaluate((element: HTMLElement) =>
      parseFloat(getComputedStyle(element).getPropertyValue('--calendar-hour')));
    await page.locator('.calendar-grid-scroll').evaluate((element: HTMLElement, hour: number) => { element.scrollTop = 8 * hour; }, pxPerHour);
    const column = await page.locator('.time-column[data-calendar-date="2026-10-20"]').boundingBox();
    assert.ok(column);
    const x = column.x + column.width / 2;
    const y = (minutes: number) => column.y + minutes * pxPerHour / 60;
    await page.mouse.move(x, y(557));
    await page.mouse.down();
    await page.mouse.move(x, y(590), { steps: 6 });
    await page.mouse.up();
    const draft = page.getByRole('form', { name: 'New calendar block' });
    await draft.getByLabel('Block name').waitFor();
    assert.equal(await draft.getByLabel('Block starts').inputValue(), '09:15');
    assert.equal(await draft.getByLabel('Block ends').inputValue(), '10:00');
    assert.equal(await page.evaluate(() => window.getSelection()?.toString()), '');
    assert.equal(await draft.getByLabel('Block name').evaluate((input: HTMLInputElement) => document.activeElement === input), true);
    const draftColumn = await page.locator('.time-column[data-calendar-date="2026-10-20"]').boundingBox();
    assert.ok(draftColumn);
    await page.mouse.click(draftColumn.x + draftColumn.width / 2, draftColumn.y + 650 * pxPerHour / 60);
    assert.equal(await page.locator('.calendar-draft-marker').count(), 1);
    assert.equal(await page.locator('[data-focused-slot], .slot-action-bar, .time-slot-hover').count(), 0);
    await draft.getByLabel('Block name').fill('Coffee');
    await draft.getByRole('button', { name: 'Save block' }).click();
    await draft.waitFor({ state: 'hidden' });
    const eventState = await service<StudentContext>('getStudentContext');
    assert.equal(eventState.commitments[0].title, 'Coffee');
    assert.equal(Date.parse(eventState.commitments[0].end) - Date.parse(eventState.commitments[0].start), 45 * 60_000);
    assert.equal(eventState.sessions.length, 0);

    await quick('study hours');
    await dialog.getByRole('button', { name: 'Study hours and suggestions' }).click();
    await dialog.getByRole('button', { name: 'Weekdays', exact: true }).click();
    await dialog.getByRole('button', { name: 'Thursday', exact: true }).click();
    await dialog.getByRole('button', { name: 'Save study hours' }).click();
    await dialog.waitFor({ state: 'hidden' });
    const active = await service<StudentContext>('getStudentContext');
    assert.deepEqual(active.availability.map(window => window.weekday), [1, 2, 3, 5]);
    assert.ok(active.sessions.length && active.sessions.every(session => !session.reserved && session.mode === 'timed'));

    await quick('progress research paper');
    await dialog.getByRole('button', { name: /Update progress.*Research paper/ }).click();
    await dialog.getByText('Add time or details', { exact: true }).click();
    await dialog.getByLabel('Minutes spent').fill('45');
    await dialog.getByRole('button', { name: 'Finished', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    const progress = await service<StudentContext>('getStudentContext');
    assert.equal(progress.logs[0].outcome, 'finished');
    assert.equal(progress.logs[0].actualMinutes, 45);

    const beforePlayback = await readFile(dbPath);
    await quick('timelapse');
    await dialog.getByRole('button', { name: /Preview future days/ }).click();
    await dialog.getByLabel('Start at').fill('2026-10-27T23:55');
    await dialog.getByRole('button', { name: 'Play timelapse' }).click();
    await dialog.getByText('Research paper', { exact: true }).waitFor();
    await dialog.getByRole('button', { name: 'Pause' }).click();
    await dialog.getByRole('button', { name: 'Step one day' }).click();
    assert.ok((await dialog.locator('time').getAttribute('dateTime'))?.startsWith('2026-10-29'));
    await dialog.getByRole('button', { name: 'Reset preview' }).click();
    assert.deepEqual(await readFile(dbPath), beforePlayback);
    await dialog.getByRole('button', { name: 'Close', exact: true }).click();

    await service('setSimulatedClock', { now: '2026-10-28T15:00:00Z' });
    await page.reload();
    const nav = page.locator('.primary-nav');
    await nav.getByRole('button', { name: 'Today', exact: true }).click();
    const grades = page.getByRole('region', { name: 'Grade follow-ups' });
    await grades.getByText('Research paper', { exact: true }).waitFor();
    await grades.getByRole('button', { name: 'Not back yet' }).click();
    await grades.waitFor({ state: 'hidden' });
    if (process.env.MOTION_UI_AUDIT_DIR) {
      await page.screenshot({ path: join(process.env.MOTION_UI_AUDIT_DIR, 'motion-today-desktop.png') });
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      const openPage = (name: string) => mainNav.getByRole('button', { name, exact: true }).click();
      async function checkScreen(name: string) {
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, name);
        if (auditDir) await page.screenshot({ path: join(auditDir, `${name}-${width}.png`) });
      }
      await openPage('Calendar');
      await page.locator('.planner').waitFor();
      await checkScreen('calendar');
      await openPage('Courses');
      await page.locator('.course-detail').waitFor();
      const courseTabs = page.locator('.course-detail .workspace-tabs');
      for (const section of ['Assessments', 'Timetable', 'Documents', 'Course info', 'Study target']) {
        await courseTabs.getByRole('button', { name: new RegExp('^' + section) }).click();
        await checkScreen('course-' + section.toLowerCase().replaceAll(' ', '-'));
      }
      await page.getByRole('button', { name: 'Import syllabi', exact: true }).click();
      await page.locator('.import-page').waitFor();
      await checkScreen('syllabus-import');
      await openPage('Courses');
      await page.getByRole('button', { name: 'Import timetable', exact: true }).click();
      await page.getByRole('heading', { name: /Import timetable/i }).first().waitFor();
      await checkScreen('timetable-import');
      await openPage('Progress');
      await page.locator('.progress-page').waitFor();
      await checkScreen('progress');
      await openPage('Connections');
      await page.getByRole('region', { name: 'Learning platforms' }).waitFor();
      await checkScreen('school-platforms');
      await page.getByRole('button', { name: 'Calendar and mail', exact: true }).click();
      await page.getByRole('region', { name: 'Calendar and mail accounts' }).waitFor();
      await checkScreen('calendar-and-mail');
      await openPage('Settings');
      await page.locator('.settings-page').waitFor();
      await checkScreen('settings');
    }

    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    mobile.on('pageerror', (error: Error) => errors.push(error.message));
    await mobile.goto(url);
    await mobile.getByRole('button', { name: 'Calendar', exact: true }).click();
    await mobile.getByRole('button', { name: 'Add event', exact: true }).click();
    await mobile.getByRole('form', { name: 'New calendar block' }).getByLabel('Block name').waitFor();
    assert.equal(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);
    if (process.env.MOTION_UI_AUDIT_DIR) {
      await mobile.screenshot({ path: join(process.env.MOTION_UI_AUDIT_DIR, 'motion-event-mobile.png') });
    }
    assert.deepEqual(errors, []);
    console.log('PASS: workspace fit and theme regressions, calendar editing, study hours, assignment progress, read-only playback and grade snooze.');
  } finally {
    await browser.close();
  }
} finally {
  server.kill();
  await rm(dir, { force: true, recursive: true });
}
