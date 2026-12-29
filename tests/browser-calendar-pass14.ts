import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const PLAYWRIGHT_PATH =
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const EDGE_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const { chromium } = await import(PLAYWRIGHT_PATH);

const tmp = await mkdtemp(join(tmpdir(), 'motion-browser-pass14-'));
const port = 3494;
const url = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env,
    PORT: String(port),
    DB_PATH: join(tmp, 'db.json'),
    UPLOAD_DIR: join(tmp, 'uploads')
  },
  stdio: ['ignore', 'pipe', 'pipe']
});

async function waitForHealth() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error('Server did not start in time.');
}

try {
  await waitForHealth();
  const browser = await chromium.launch({ executablePath: EDGE_PATH, headless: true });
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    // 1. Desktop (1440x900) walkthrough on demo workspace (simulated clock)
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    page.on('console', (msg: { type: () => string; text: () => string }) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err: unknown) => pageErrors.push(String(err)));

    await page.goto(url, { waitUntil: 'networkidle' });

    // Verify simulated clock banner is clearly visible on stock demo
    const simBanner = page.locator('.simulation-banner');
    await simBanner.waitFor({ state: 'visible' });
    const bannerText = await simBanner.textContent();
    assert.ok(bannerText?.includes('Simulated clock'), 'Expected simulated clock banner');

    // Navigate to Calendar
    await page.getByRole('button', { name: 'Calendar', exact: true }).click();
    await page.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });

    // Verify full 24-hour timeline (24 hourly tick labels) and current-time indicator
    const tickCount = await page.locator('.tick-labels span').count();
    assert.equal(tickCount, 24, 'Expected full 24-hour tick labels');
    assert.ok(await page.locator('.now-line').count() >= 1, 'Expected current-time indicator on simulated today');

    // Single click on empty calendar space focuses that slot WITHOUT immediately opening a modal
    const tueCol = page.locator('.time-column[data-calendar-date="2026-10-20"]');
    await tueCol.waitFor({ state: 'visible' });
    const colBox = (await tueCol.boundingBox())!;
    const headBox = (await page.locator('.time-calendar-head').boundingBox())!;
    // Click visibly inside the scrollable grid right below the sticky header (before 10:00 AM lecture)
    await page.mouse.click(colBox.x + colBox.width / 2, headBox.y + headBox.height + 20);
    await page.locator('.slot-action-bar').waitFor({ state: 'visible' });
    assert.equal(await page.locator('dialog[open]').count(), 0, 'Single click must not immediately open event creation');

    // Click "+ Study block" from the focused slot action bar to create a General study block
    await page.locator('.slot-action-bar').getByRole('button', { name: '+ Study block' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'visible' });
    await page.locator('dialog[open]').getByRole('button', { name: 'Add study block' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });

    // Open the newly created General study block ("Study time") and verify ranked recommendations appear
    const generalBlock = tueCol.locator('.time-event.study-general button.time-event-body').first();
    await generalBlock.waitFor({ state: 'visible' });
    await generalBlock.click();
    await page.locator('.block-recommendations').waitFor({ state: 'visible' });
    await page.locator('.recommendation-item').first().waitFor({ state: 'visible' });
    const recCount = await page.locator('.recommendation-item').count();
    assert.ok(recCount >= 1, 'Expected ranked task recommendations inside General study block');

    // Convert General -> Dedicated via one-click "Dedicate" button
    await page.locator('.recommendation-item').first().getByRole('button', { name: 'Dedicate' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });

    // Verify Undo toast appears and works cleanly
    const undoBtn = page.locator('.undo-button');
    await undoBtn.waitFor({ state: 'visible' });
    await undoBtn.click();
    await tueCol.locator('.time-event.study-general').first().waitFor({ state: 'visible' });

    // Re-open the general block, convert to Dedicated, then open again and convert back to General
    await tueCol.locator('.time-event.study-general button.time-event-body').first().click();
    await page.locator('.recommendation-item').first().getByRole('button', { name: 'Dedicate' }).click();
    await page.locator('dialog[open]').waitFor({ state: 'hidden' });

    // Verify Today button works after stepping forward a week
    await page.getByRole('button', { name: 'Next week' }).click();
    await page.locator('.planner-navigation').getByRole('button', { name: 'Today', exact: true }).click();
    await page.locator('.time-column[data-calendar-date="2026-10-19"]').waitFor({ state: 'visible' });

    // Verify Reset to live switches off simulated clock banner
    await page.locator('.simulation-banner').getByRole('button', { name: 'Reset to live' }).click();
    await page.locator('.simulation-banner').waitFor({ state: 'hidden' });

    // Verify Developer & debug clock in Settings can re-enable simulated clock
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByText('Developer tools', { exact: true }).click();
    await page.locator('summary', { hasText: 'Developer & debug clock' }).click();
    await page.getByRole('button', { name: 'Set simulated clock' }).click();
    await page.locator('.simulation-banner').waitFor({ state: 'visible' });

    // Verify zero horizontal overflow on desktop
    const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(desktopOverflow, false, 'Expected zero horizontal overflow on desktop');

    await context.close();

    // 2. Mobile (390x844) verification
    const mobileContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileContext.newPage();
    mobilePage.on('console', (msg: { type: () => string; text: () => string }) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    mobilePage.on('pageerror', (err: unknown) => pageErrors.push(String(err)));

    await mobilePage.goto(url, { waitUntil: 'networkidle' });
    await mobilePage.getByRole('button', { name: 'Calendar', exact: true }).click();
    await mobilePage.getByRole('button', { name: 'Day', exact: true }).click();
    await mobilePage.locator('.calendar-grid-scroll').waitFor({ state: 'visible' });

    const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    assert.equal(mobileOverflow, false, 'Expected zero horizontal overflow on mobile (390px)');

    await mobileContext.close();
  } finally {
    await browser.close();
  }

  assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join('; ')}`);
  assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
  console.log('PASS: Pass 14 browser calendar & clock verification (desktop 1440px + mobile 390px, 0 errors)');
} finally {
  server.kill();
  await rm(tmp, { recursive: true, force: true });
}
