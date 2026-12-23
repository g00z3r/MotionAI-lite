import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import Zip from 'adm-zip';
import { positionedPdf } from '../tests/pdf-fixture.ts';

const playwright = process.env.MOTION_EVAL_PLAYWRIGHT;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
const temp = await mkdtemp(join(tmpdir(), 'motion-progressive-review-'));
const dbPath = join(temp, 'db.json');
const port = process.env.MOTION_EVAL_PORT ?? '4412';
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { windowsHide: true,
  env: { ...process.env, NODE_ENV: 'production', PORT: port, DB_PATH: dbPath, UPLOAD_DIR: join(temp, 'uploads'),
    MOTION_EMPTY_WORKSPACE: '1', MOTION_SYLLABUS_ASSESSMENT_WINDOWS: '0', MOTION_SYLLABUS_DATE_FIRST_TESTS: '0' },
});
let serverError = '';
server.stderr.on('data', bytes => { serverError += bytes.toString(); });
let browser;
const txt = (name, lines) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(lines.join('\n')) });
const publicPdf = name => resolve('data/syllabus-corpus', `pass10-mcgill-${name}.pdf`);
try {
  let ready = false;
  for (let i = 0; i < 80 && !ready; i++) {
    if (server.exitCode !== null) throw new Error(serverError);
    ready = await fetch(`${url}/api/health`).then(response =>
      response.ok && response.headers.get('X-Motion-Importer-Version') === '15B.3.1').catch(() => false);
    if (!ready) await delay(125);
  }
  assert.ok(ready, serverError);
  browser = await chromium.launch({ executablePath: process.env.MOTION_EVAL_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const button = name => page.getByRole('button', { name, exact: true });
  const call = async (name, data = {}) => {
    const response = await page.request.post(`${url}/api/services/${name}`, { data });
    const result = await response.json();
    assert.ok(response.ok(), JSON.stringify(result));
    return result.data;
  };
  const setup = async (label, start, end, files) => {
    await page.goto(url);
    await page.getByLabel('Semester name').fill(label);
    await page.getByLabel('First day of classes').fill(start);
    await page.getByLabel('Last day of semester').fill(end);
    await button('Continue to timetable').click();
    await button('Skip timetable & continue').click();
    await page.locator('input[type=file]').setInputFiles(files);
    await button('Continue to review').click();
  };
  const finish = async () => {
    await button('Continue to preferences').click();
    await button('Skip preferences & finish').click();
    await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
  };
  const newTerm = async (label, start, end) => {
    const semester = await call('createSemester', { label, start, end });
    await call('selectSemester', { id: semester.id });
    return semester.id;
  };

  await setup('Winter 2024', '2024-01-01', '2024-04-30', [publicPdf('geog202')]);
  await finish();
  const geography = await call('getStudentContext');
  assert.ok(geography.courses.some(course => course.code === 'GEOG 202'));
  const geographyTerm = geography.semester.id;
  await newTerm('Winter 2025', '2025-01-01', '2025-04-30');
  await setup('Winter 2025', '2025-01-01', '2025-04-30', [publicPdf('psyc305')]);
  await finish();
  assert.ok((await call('getStudentContext')).courses.some(course => course.code === 'POTH 305'));

  const pdf = { name: 'studio.pdf', mimeType: 'application/pdf', buffer: Buffer.from(positionedPdf([
    {text:'Course code: DESN 102'},{text:'Course title: Research Studio'},{text:'Fall 2024'},
    {text:'Project due November 16, 2024 (30%)'},{text:'Project due November 19, 2024 (40%)'},
  ]), 'base64') };
  const docx = new Zip();
  const paragraphs = ['Course code: BIOL 241','Course name: Field Biology','Fall 2024','Final exam TBA (100%)'];
  docx.addFile('word/document.xml', Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map(text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('')}</w:body></w:document>`));
  const word = {name:'biology.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:docx.toBuffer()};
  const years = txt('workshop.txt', ['Course code: DESN 207','Course name: Design Workshop','Assessment',
    'Project 1 due Oct 8 (20%)','Project 2 due Nov 12 (30%)','Project 3 due Dec 3 (50%)']);
  const reliable = txt('math.txt', ['Course code: MATH 228','Course name: Applied Math','Fall 2024',
    'Final exam due December 10, 2024 (100%)']);
  await newTerm('Fall 2024', '2024-09-01', '2024-12-31');
  const poth = {name:'pass10-mcgill-poth204.pdf',mimeType:'application/pdf',buffer:await readFile(publicPdf('poth204'))};
  await setup('Fall 2024', '2024-09-01', '2024-12-31', [poth, pdf, word, years, reliable]);
  await page.getByRole('heading', { name: 'When is this assessment due?' }).waitFor();
  const before = await readFile(dbPath);
  const started = performance.now();
  await page.locator('.syllabus-region canvas:visible').waitFor();
  assert.match(await page.locator('.resolution-quote').innerText(), /Project due November/);
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement?.closest('.resolution-layout')));
  await button('Use 2024-11-19').click();
  await button('Use 40%').click();
  await page.getByRole('button', { name: /^Review \d+ optional/ }).click();
  await page.getByText('Review 3 dates together', { exact: true }).click();
  await page.getByText('Project 3 · 2024-12-03', { exact: true }).waitFor();
  await button('Use 2024 for these dates').click();
  const suggestionReviewMs = Math.round(performance.now() - started);
  const math = page.locator('article').filter({ hasText: 'MATH 228' });
  await math.getByRole('button', { name: 'Inspect syllabus & edit' }).click();
  await page.getByText('Preview assessments', { exact: true }).click();
  await button('Edit Final exam').click();
  await page.getByLabel('Weight (%)', { exact: true }).fill('95');
  await button('Return to syllabus review').click();
  await button('Done editing').click();
  assert.deepEqual(await readFile(dbPath), before);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await finish();
  const fall = await call('getStudentContext');
  assert.equal(fall.courses.length, 5);
  assert.equal(fall.documents.length, 5);
  assert.ok(fall.courses.some(course => course.code === 'POTH 204'));
  assert.ok(fall.assessments.some(row => row.courseId === fall.courses.find(course => course.code === 'MATH 228')?.id &&
    row.dueDate === '2024-12-10' && row.weightPercent === 95));
  assert.ok(fall.assessments.some(row => row.title === 'Project' && row.dueDate === '2024-11-19' && row.weightPercent === 40));
  assert.deepEqual(fall.assessments.filter(row => /^Project [123]$/.test(row.title)).map(row => row.dueDate).sort(),
    ['2024-10-08', '2024-11-12', '2024-12-03']);
  assert.equal(fall.sessions.length, 0);
  await call('selectSemester', { id: geographyTerm });
  const previous = await call('getStudentContext');
  for (const field of ['courses', 'assessments', 'documents', 'academicActivities', 'sessions']) {
    assert.deepEqual(previous[field], geography[field]);
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ publicPdfImports: 3, simultaneousFiles: 5, mobileWidth: 390, correctionsApplied: 5,
    correctionClicks: 5, typedSuggestionFields: 0, suggestionReviewMs, confidentAssessmentEdited: true }));
} catch (error) {
  const page = browser?.contexts()[0]?.pages()[0];
  if (page) console.error((await page.locator('body').innerText()).slice(0, 3200));
  throw error;
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exited = once(server, 'exit');
    server.kill();
    await exited;
  }
  // The exact directory was created by mkdtemp for this run.
  assert.equal(resolve(temp, '..'), resolve(tmpdir()));
  await rm(temp, { recursive: true, force: true });
}
