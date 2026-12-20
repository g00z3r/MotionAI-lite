import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const PLAYWRIGHT_PATH =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

async function waitForServer(url: string, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise(r => setTimeout(r, 250));
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

async function run() {
  const dir = await mkdtemp(join(tmpdir(), 'motion-browser-pass14-1-'));
  const port = 4192;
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

    // Navigate directly to Calendar — no dropdown or engine configuration needed
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });

    // Verify NO legacy "Suggested" dropdown bar above the calendar
    const legacyDropdownCount = await page.locator('.recommendation-grid, .day-recommendations').count();
    assert.equal(legacyDropdownCount, 0, 'Legacy Suggested dropdown row must be removed');

    // 1a. Automatically positioned provisional recommendations with dashed borders
    const provisionalBlocks = page.locator('.time-event.is-provisional');
    await provisionalBlocks.first().waitFor({ state: 'visible' });
    const initialProvisionalCount = await provisionalBlocks.count();
    assert.ok(initialProvisionalCount >= 2, `Expected >=2 provisional blocks on calendar, found ${initialProvisionalCount}`);

    // Verify visual distinction: dashed border on provisional
    const provBorderStyle = await provisionalBlocks.first().evaluate((el: Element) => getComputedStyle(el).borderTopStyle);
    assert.equal(provBorderStyle, 'dashed', 'Provisional block must have dashed border');

    // 1b. Single-click confirmation (checkmark button, no modal)
    const firstBlock = provisionalBlocks.first();
    const firstId = await firstBlock.getAttribute('data-motion-id');
    assert.ok(firstId);
    await firstBlock.locator('.provisional-confirm').click();

    // No modal should open
    const openDialogCount = await page.locator('dialog[open]').count();
    assert.equal(openDialogCount, 0, 'Confirming a provisional block must not open a modal');

    // Block transitions to confirmed (solid border)
    const confirmedBlock = page.locator(`.time-event.is-confirmed[data-motion-id="${firstId}"]`);
    await confirmedBlock.waitFor({ state: 'visible' });
    const confBorderStyle = await confirmedBlock.evaluate((el: Element) => getComputedStyle(el).borderTopStyle);
    assert.equal(confBorderStyle, 'solid', 'Confirmed block must have solid border');

    // Verify unobtrusive Undo works and then re-confirm
    const undoBtn = page.locator('.undo-button');
    await undoBtn.waitFor({ state: 'visible' });
    await undoBtn.click();
    await page.locator(`.time-event.is-provisional[data-motion-id="${firstId}"]`).waitFor({ state: 'visible' });
    await page.locator(`.time-event.is-provisional[data-motion-id="${firstId}"] .provisional-confirm`).click();
    await confirmedBlock.waitFor({ state: 'visible' });

    // 1c. Changing a provisional contender via compact contextual Change menu & confirming
    const secondProvisional = page.locator('.time-event.is-provisional').first();
    const secondId = await secondProvisional.getAttribute('data-motion-id');
    assert.ok(secondId);
    const beforeChangeTitle = await secondProvisional.locator('.time-event-body strong').textContent();

    await secondProvisional.locator('.provisional-change').click();
    const menu = page.locator('.provisional-menu');
    await menu.waitFor({ state: 'visible' });
    const altItems = menu.locator('.provisional-menu-item:not(.is-dismiss)');
    await altItems.first().waitFor({ state: 'visible' });
    const altCount = await altItems.count();
    assert.ok(altCount >= 1, 'Expected alternative contenders in Change menu');
    await altItems.first().click();

    // Still provisional after changing contender, title updated
    const updatedProvisional = page.locator(`.time-event.is-provisional[data-motion-id="${secondId}"]`);
    await updatedProvisional.waitFor({ state: 'visible' });
    const afterChangeTitle = await updatedProvisional.locator('.time-event-body strong').textContent();
    assert.notEqual(afterChangeTitle, beforeChangeTitle, 'Expected title to update after selecting alternative contender');

    // Confirm the changed contender
    await updatedProvisional.locator('.provisional-confirm').click();
    await page.locator(`.time-event.is-confirmed[data-motion-id="${secondId}"]`).waitFor({ state: 'visible' });

    // 1d. Drag & resize verification on a remaining provisional block (draggable + resize handle present)
    const thirdProvisional = page.locator('.time-event.is-provisional').first();
    if (await thirdProvisional.count() > 0) {
      const thirdId = await thirdProvisional.getAttribute('data-motion-id');
      const isDraggable = await thirdProvisional.locator('.time-event-body').getAttribute('draggable');
      assert.equal(isDraggable, 'true', 'Provisional block must be draggable');
      const hasResize = await thirdProvisional.locator('.resize-event').count();
      assert.ok(hasResize >= 1, 'Provisional block must have a resize handle');

      // Dismiss via Change menu -> Dismiss suggestion
      await thirdProvisional.locator('.provisional-change').click();
      await page.locator('.provisional-menu .is-dismiss').click();
      await page.locator(`[data-motion-id="${thirdId}"]`).waitFor({ state: 'detached' });

      // Undo dismissal restores it as provisional
      await page.locator('.undo-button').click();
      await page.locator('.time-event.is-provisional').first().waitFor({ state: 'visible' });
    }

    // 1e. Verify consistent visual distinction across Original, Light, and Dark themes
    for (const theme of ['original', 'light', 'dark'] as const) {
      await page.evaluate((t: string) => {
        document.documentElement.dataset.appearance = t;
      }, theme);
      const provBg = await page.locator('.time-event.is-provisional').first().evaluate((el: Element) => getComputedStyle(el).backgroundColor);
      const confBg = await page.locator('.time-event.is-confirmed').first().evaluate((el: Element) => getComputedStyle(el).backgroundColor);
      assert.notEqual(provBg, confBg, `Expected distinct provisional vs confirmed backgrounds in ${theme} theme`);
    }

    // Check zero horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(desktopOverflow, false, 'Expected zero horizontal overflow on desktop');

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

    // Mobile defaults to Agenda view — verify provisional rows have Change & Confirm controls with >=34px touch target
    const mobileProvRow = mobilePage.locator('.agenda-provisional').first();
    await mobileProvRow.waitFor({ state: 'visible' });
    const confirmBox = await mobileProvRow.locator('.provisional-confirm').boundingBox();
    assert.ok(confirmBox && confirmBox.width >= 34 && confirmBox.height >= 34, 'Mobile confirm button must have >=34px touch target');

    // Confirm on mobile Agenda view with single tap
    const mobileProvBefore = await mobilePage.locator('.agenda-provisional').count();
    await mobileProvRow.locator('.provisional-confirm').click();
    await mobilePage.waitForTimeout(300);
    const mobileProvAfter = await mobilePage.locator('.agenda-provisional').count();
    assert.equal(mobileProvAfter, mobileProvBefore - 1, 'Mobile single-tap confirm should immediately confirm provisional row');

    // Switch to Day view on mobile and verify 24h grid + zero overflow
    await mobilePage.getByRole('button', { name: 'Day', exact: true }).click();
    await mobilePage.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });

    const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(mobileOverflow, false, 'Expected zero horizontal overflow on mobile (390px)');

    await mobileContext.close();

    assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('PASS: Pass 14.1 desktop (1440x900) and mobile (390x844) provisional scheduling walkthroughs (Original/Light/Dark, 0 console/page errors, 0 overflow).');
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
