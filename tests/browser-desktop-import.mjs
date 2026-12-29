import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
const { _electron } = await import('file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs');
const dir = await mkdtemp(join(tmpdir(), 'motion-exe-check-'));
const port = 3543;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { env: {
  ...process.env, PORT: String(port), DB_PATH: join(dir, 'db.json'), UPLOAD_DIR: join(dir, 'uploads')
}, stdio: 'inherit' });
let app;
try {
  const root = 'http://127.0.0.1:' + port;
  for (let i = 0; i < 60; ++i) {
    if (await fetch(root + '/api/health').then(r => r.ok).catch(() => false)) break;
    await delay(200);
  }
  app = await _electron.launch({ executablePath: process.argv[2], args: ['--user-data-dir=' + join(dir, 'profile')], env: {
    ...process.env, MOTION_DESKTOP_PORT: String(port)
  } });
  const page = await app.firstWindow();
  await app.evaluate(async ({ session }) => {
    const fixtures = {
      '/api/v1/courses': [
        { id: 1, name: 'Native Biology', course_code: 'BIO 210', term: { name: 'Fall 2026' } },
        { id: 2, name: 'Earlier Biology', course_code: 'BIO 110', term: { name: 'Winter 2026',
          start_at: '2026-01-05T00:00:00Z', end_at: '2026-04-30T00:00:00Z' } }
      ],
      '/api/v1/users/self/profile': { id: 41 },
      '/api/v1/courses/1/assignments': [{ id: 11, name: 'Native field report', due_at: '2026-11-04T18:00:00Z' }],
      '/api/v1/announcements': []
    };
    await session.fromPartition('persist:motion-school').protocol.handle('https', request => {
      const url = new URL(request.url);
      if (url.hostname !== 'canvas.school.test') return new Response('', { status: 404 });
      if (url.pathname === '/api/v1/users/self/profile') return Response.json({ id: globalThis.motionSchoolAccount ?? 41 });
      if (url.pathname === '/') return new Response('<title>Canvas</title><h1>Canvas</h1>', { headers: { 'Content-Type': 'text/html' } });
      return Response.json(fixtures[url.pathname] ?? []);
    });
  });
  await page.getByRole('button', { name:'Connections', exact:true }).click();
  await page.getByRole('searchbox', { name:'Find your school' }).fill('McMaster');
  await page.getByRole('button', { name:'McMaster University', exact:true }).click();
  await page.getByText('https://avenue.mcmaster.ca/', { exact:true }).waitFor();
  await page.getByText('Use my school’s sign-in link', { exact: true }).click();
  await page.getByRole('button', { name:'Connect Canvas', exact:true }).click();
  await page.getByLabel('School sign-in link').fill('https://canvas.school.test/');
  await page.getByRole('button', { name:'Open school window' }).click();
  await page.getByRole('button', { name:'Find courses' }).click();
  const course = page.getByRole('checkbox', { name:/Native Biology/ });
  await course.check();
  assert.equal(await page.getByRole('checkbox', { name:/Earlier Biology/ }).isVisible(), false);
  await page.getByText('Import options', { exact: true }).click();
  await page.getByRole('checkbox', { name:/Check for updates while Motion is open/ }).check();
  await page.getByRole('button', { name:'Review selected courses' }).click();
  await page.locator('summary').filter({ hasText: 'BIO 210' }).click();
  await page.getByText('Native field report', { exact:true }).waitFor({ timeout: 12000 });
  await page.getByRole('button', { name:'Save selected courses and updates' }).click();
  await page.getByText('1 courses, 1 assignments and 0 updates saved.', { exact: true }).waitFor();
  await app.evaluate(() => { globalThis.motionSchoolAccount = 42; });
  await page.getByRole('button', { name:'Sync now', exact:true }).click();
  await page.getByText('Sign in with the original school account', { exact:false }).waitFor();
  await app.evaluate(() => { globalThis.motionSchoolAccount = 41; });
  await page.getByRole('button', { name:'Sync now', exact:true }).click();
  await page.getByText('Up to date', { exact:false }).waitFor();
  assert.equal(await page.locator('body').innerText().then(text => text.includes('Companion link code')), false);
  console.log('PASS: Motion.exe opened the school window, discovered Canvas courses, staged review and saved the selected assignment.');
} finally {
  await app?.close();
  server.kill();
}

