import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { importDocument } from '../training-lab/core/corpus';
import { interpretDocument } from '../training-lab/core/queue';
import { labPath, writeJson } from '../training-lab/core/storage';
import { positionedPdf } from './pdf-fixture';

const playwrightPath = process.env.PLAYWRIGHT_MODULE ??
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const { chromium } = await import(playwrightPath);
const store = await mkdtemp(join(tmpdir(), 'motion-human-browser-'));
process.env.LAB_DIR = store;
const port = '3497';
const url = 'http://127.0.0.1:' + port;
const actor = { type: 'human' as const, id: 'browser-fixture' };
const sample = positionedPdf([
  { text: 'HIST 2A03 History and Society' }, { text: 'Fall 2026' },
  { text: 'Instructor: Dr. Jane Doe  Email: jane.doe@example.edu' },
  { text: 'Class schedule: Mondays 10:00 AM - 11:00 AM' }, { text: 'Grading and Assessments' },
  { text: 'Research Essay (30%) due October 15, 2026' },
  { text: 'Midterm Test (30%) on November 2, 2026' },
  { text: 'Final Exam (40%) scheduled by the Registrar' },
  { text: 'Participation is assessed through informal discussion.' },
]);
const { docId } = await importDocument('history-fixture.pdf', Buffer.from(sample, 'base64'), { actor, institution: 'Fixture University', enqueue: false });
assert.ok(docId);
await interpretDocument(docId);
const splitsPath = labPath('splits.json');
await writeJson(splitsPath, { schemaVersion: 1, ratios: { train: .6, validation: .2, test: .2 },
  groups: { demo: { split: 'train', locked: false, docIds: [docId], reasons: [] } }, docGroup: { [docId]: 'demo' }, updatedAt: new Date().toISOString() });
const splits = await readFile(splitsPath);
const developerAnnotations = await readFile(labPath('documents', docId, 'annotation.json'));
let server: ChildProcess | undefined;
let serverError = '';
async function start() {
  server = spawn(process.execPath, ['--import', 'tsx', 'training-lab/server.ts'], {
    env: { ...process.env, LAB_DIR: store, LAB_PORT: port }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr?.on('data', (chunk: Buffer) => { serverError += chunk.toString(); });
  for (let i = 0; i < 100; i++) {
    if (await fetch(url + '/api/health').then(r => r.ok).catch(() => false)) return;
    if (server.exitCode !== null) break;
    await delay(150);
  }
  throw new Error('Lab did not start. ' + serverError);
}
async function stop() {
  if (!server || server.exitCode !== null || server.signalCode) return;
  const done = once(server, 'exit');
  server.kill();
  await done;
}
const browser = await chromium.launch({ headless: true,
  executablePath: process.env.BROWSER_EXECUTABLE ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
try {
  await start();
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', (error: Error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('motion-lab-actor', 'human:browser-fixture'));
  await page.goto(url);
  await page.getByRole('button', { name: 'Quick Work', exact: true }).click();
  const job = page.getByRole('region', { name: 'Annotation job' });
  const evidence = page.getByRole('region', { name: 'Syllabus evidence' });
  await job.getByText('Motion’s proposed answer').waitFor();
  await evidence.locator('mark').first().waitFor();
  const question = await job.getByRole('heading', { level: 2 }).textContent();
  await page.keyboard.press('c');
  await page.getByText('Decision saved', { exact: true }).waitFor();
  assert.notEqual(await job.getByRole('heading', { level: 2 }).textContent(), question);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await job.getByRole('heading', { name: question!, exact: true }).waitFor();
  await page.getByRole('button', { name: 'Workspace home' }).click();
  await page.getByRole('button', { name: 'Choose Job Type' }).click();
  await page.getByLabel('Job type').selectOption('deadlines');
  await page.getByRole('button', { name: 'Start review' }).click();
  await job.getByRole('heading', { name: /^When is/ }).waitFor();
  await evidence.getByRole('searchbox').fill('Registrar');
  await evidence.getByRole('button', { name: /^Page 1.*Registrar/ }).click();
  const showOriginal = evidence.getByRole('button', { name: 'Show original page' });
  if (await showOriginal.count()) await showOriginal.click();
  await evidence.locator('canvas:visible').waitFor();
  await job.getByRole('button', { name: 'Edit', exact: true }).click();
  await job.getByLabel('Enter a date or phrase').fill('October 28 at 5 pm');
  await job.getByRole('button', { name: 'Interpret', exact: true }).click();
  assert.equal(await job.getByLabel('Date', { exact: true }).inputValue(), '2026-10-28');
  assert.equal(await job.getByLabel('Time', { exact: true }).inputValue(), '17:00');
  await job.getByLabel('Date state').selectOption('unannounced');
  await job.getByRole('button', { name: 'Save correction' }).click();
  await page.getByText('Decision saved', { exact: true }).waitFor();

  await stop();
  await start();
  await page.reload();
  await page.getByRole('button', { name: 'Continue Previous Session' }).click();
  await job.getByText('Motion’s proposed answer').waitFor();
  await page.getByRole('button', { name: 'Workspace home' }).click();
  await page.getByRole('button', { name: 'Review My Contributions' }).click();
  await page.getByText(/· edit · Collected · Deadlines/).waitFor();
  const persisted = await fetch(url + '/api/human/summary?actor=human:browser-fixture').then(r => r.json());
  assert.equal(persisted.result.corrections, 1);

  await page.getByRole('button', { name: 'Workspace home' }).click();
  await page.getByRole('button', { name: 'Build Complete Answer Key' }).click();
  await page.getByRole('button', { name: 'Open answer key' }).click();
  await job.getByRole('heading', { name: /course code/i }).waitFor();
  await job.getByRole('button', { name: 'Correct', exact: true }).click();
  await job.getByRole('heading', { name: /right assessments/i }).waitFor();
  await job.getByRole('button', { name: 'Edit', exact: true }).click();
  const names = job.getByRole('textbox', { name: 'Assessment name', exact: true });
  assert.ok(await names.count() >= 2);
  await job.getByRole('checkbox', { name: /Select Research Essay/ }).check();
  await job.getByRole('checkbox', { name: /Select Midterm Test/ }).check();
  await job.getByRole('button', { name: 'Group selected', exact: true }).click();
  await job.getByLabel('Group name').fill('Coursework');
  await job.getByLabel('Weight for each selected (%)').fill('30');
  await job.getByRole('button', { name: 'Apply weight' }).click();
  await job.getByText('Bulk dates and recurrence').click();
  await job.getByLabel('Date state').first().selectOption('not-specified');
  await job.getByRole('button', { name: 'Apply deadline' }).click();
  await job.getByRole('button', { name: 'Add assessment' }).click();
  await names.last().fill('Reading journal');
  const journal = job.locator('.human-box').filter({ has: page.getByRole('checkbox', { name: 'Select Reading journal', exact: true }) });
  await journal.getByRole('button', { name: 'Details', exact: true }).click();
  await journal.getByRole('button', { name: 'Split into parts' }).click();
  const added = job.locator('.human-box').filter({ has: page.getByRole('checkbox', { name: /Select Reading journal — part 2/ }) });
  await added.getByRole('button', { name: 'Details', exact: true }).click();
  await added.getByRole('button', { name: 'Remove assessment' }).click();
  await job.getByRole('button', { name: 'Save correction' }).click();
  await job.getByRole('heading', { name: /calculate the final grade/ }).waitFor();
  await job.getByRole('button', { name: 'Correct', exact: true }).click();
  await job.getByRole('heading', { name: /instructors and teaching/ }).waitFor();
  await job.getByRole('button', { name: 'Correct', exact: true }).click();
  await job.getByRole('heading', { name: /weekly and reading schedules/ }).waitFor();
  await evidence.getByRole('button', { name: /Attach evidence row/ }).first().click();
  await job.getByRole('button', { name: 'Correct', exact: true }).click();
  await job.getByRole('heading', { name: /Motion miss/ }).waitFor();
  await job.getByRole('button', { name: 'Edit', exact: true }).click();
  await job.getByLabel('I reviewed the entire page').check();
  await job.getByLabel('What was missed or misread?').fill('A separate optional discussion exercise appears in the source.');
  await job.getByRole('button', { name: 'Add assessment' }).click();
  await job.getByRole('textbox', { name: 'Assessment name', exact: true }).last().fill('Discussion exercise');
  await job.getByRole('button', { name: 'Save correction' }).click();
  await page.getByRole('heading', { name: 'Answer key complete' }).waitFor();
  const key = await fetch(url + '/api/human/key/' + docId + '?actor=human:browser-fixture').then(r => r.json());
  assert.equal(key.status, 'Fully verified');
  assert.ok(key.pageReviews[0].decision.answer.items.some((a: { title: string }) => a.title === 'Discussion exercise'));
  assert.ok(key.sections.find((v: { answer: { kind: string } }) => v.answer.kind === 'assessments').answer.items.some((a: { title: string }) => a.title === 'Coursework'));

  await page.getByRole('button', { name: 'Developer Workspace' }).click();
  await page.getByRole('button', { name: 'Corpus', exact: true }).click();
  await page.getByText('history-fixture.pdf', { exact: true }).first().waitFor();
  assert.deepEqual(await readFile(splitsPath), splits);
  assert.deepEqual(await readFile(labPath('documents', docId, 'annotation.json')), developerAnnotations);
  assert.deepEqual(errors, []);
  console.log('Human Workspace browser test passed, including a server restart and preserved Developer Workspace.');
} finally {
  await browser.close();
  await stop();
}
