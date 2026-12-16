import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Zip from 'adm-zip';
import { positionedPdf } from '../tests/pdf-fixture.ts';

const playwright = process.env.MOTION_EVAL_PLAYWRIGHT;
const { chromium } = await import(playwright ? pathToFileURL(playwright).href : 'playwright');
const temp = await mkdtemp(join(tmpdir(), 'motion-pass10-'));
const port = process.env.MOTION_EVAL_PORT ?? '4410';
const root = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], { windowsHide: true,
  env: { ...process.env, NODE_ENV: 'production', DB_PATH: join(temp, 'db.json'), UPLOAD_DIR: join(temp, 'uploads'), PORT: port, MOTION_EMPTY_WORKSPACE: '1' } });
let serverError = '';
server.stderr.on('data', bytes => { serverError += bytes.toString(); });
let browser;
try {
  for (let i = 0; i < 80; i++) {
    if (server.exitCode !== null) throw new Error(serverError);
    if (await fetch(`${root}/api/health`).then(res => res.ok).catch(() => false)) break;
    await new Promise(done => setTimeout(done, 125));
  }
  browser = await chromium.launch({ executablePath: process.env.MOTION_EVAL_BROWSER, headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(9000);
  let clicks = 0, fills = 0, fullDocumentOpens = 0;
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(`${message.text()} ${message.location().url}`); });
  page.on('popup', () => { fullDocumentOpens++; });
  const click = async locator => { await locator.click(); clicks++; };
  const fill = async (locator, value) => { await locator.fill(value); fills++; };
  const button = name => page.getByRole('button', { name, exact: true });
  const call = async (service, data = {}) => {
    const response = await page.request.post(`${root}/api/services/${service}`, { data });
    const json = await response.json();
    assert.ok(response.ok(), JSON.stringify(json));
    return json.data;
  };

  // Two terms allow the public documents to be reviewed in their actual dates.
  await call('updateSemester', { label: 'Winter 2024', start: '2024-01-01', end: '2024-04-30' });
  await page.goto(root);
  let started = performance.now();
  await page.locator('input[type=file]').first().setInputFiles(resolve('data/syllabus-corpus/pass10-mcgill-geog202.pdf'));
  const geography = page.locator('.import-course-card').filter({ hasText: 'GEOG 202' });
  await geography.getByText('Ready', { exact: true }).waitFor();
  await click(geography.getByLabel(/Add class times/));
  await click(button('Save 1 course & continue'));
  await click(button('Skip timetable'));
  await click(button('Skip for now'));
  await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
  const geographyState = await call('getStudentContext');
  assert.equal(geographyState.courses[0].code, 'GEOG 202');
  assert.equal(geographyState.academicActivities.filter(item => item.confirmed && !item.optional).length, 2);
  assert.equal(geographyState.academicActivities.filter(item => item.kind === 'officeHours' && item.contactId).length, 2);
  assert.equal(geographyState.sessions.length, 0);
  console.log(JSON.stringify({ session: 'public GEOG 202', clicks, fileSelections: 1, fullDocumentOpens, ms: Math.round(performance.now()-started) }));

  for (const [year, term, name, code] of [['2024','Fall','poth204','POTH 204'],['2025','Winter','psyc305','POTH 305']]) {
    const semester = await call('createSemester', { label: `${term} ${year}`, start: `${year}-${term==='Fall'?'09-01':'01-01'}`, end: `${year}-${term==='Fall'?'12-31':'04-30'}` });
    await call('selectSemester', { id: semester.id });
    await page.reload();
    const previousClicks=clicks;
    started=performance.now();
    await page.locator('input[type=file]').first().setInputFiles(resolve(`data/syllabus-corpus/pass10-mcgill-${name}.pdf`));
    await page.locator('.import-course-card').filter({ hasText: code }).getByText('Ready', { exact: true }).waitFor();
    await click(button('Save 1 course & continue'));
    await click(button('Skip timetable'));
    await click(button('Skip for now'));
    await page.getByRole('heading', { name: 'Calendar', exact: true }).waitFor();
    const state=await call('getStudentContext');
    assert.equal(state.courses[0].code,code);
    assert.equal(state.sessions.length,0);
    assert.ok(state.academicActivities.some(item=>item.aggregate && /assignments/i.test(item.title)));
    console.log(JSON.stringify({ session: `public ${code}`, clicks:clicks-previousClicks, fileSelections:1, fullDocumentOpens, ms:Math.round(performance.now()-started) }));
  }

  const semester=await call('createSemester',{label:'Review test',start:'2026-09-01',end:'2026-12-22'});
  await call('selectSemester',{id:semester.id});
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  const pdf = { name: 'studio.pdf', mimeType: 'application/pdf', buffer: Buffer.from(positionedPdf([
    {text:'Course code: DESN 102'},{text:'Course title: Research Studio'},{text:'Fall 2026'},
    {text:'Project due November 16, 2026 (30%)'},{text:'Project due November 19, 2026 (40%)'},
  ]), 'base64') };
  const p = text => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`;
  const docx = new Zip();
  const paragraphs = ['Course code: BIOL 241','Course name: Field Biology','Fall 2026','Final exam due November 24, 2026 (30%)','Final exam due November 27, 2026 (40%)'];
  docx.addFile('word/document.xml',Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.map(p).join('')}</w:body></w:document>`));
  const word = {name:'biology.docx',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',buffer:docx.toBuffer()};
  const text = {name:'source.txt',mimeType:'text/plain',buffer:Buffer.from('Course name: Media Studies\nFall 2026\nFinal exam TBA (30%)')};
  const priorClicks = clicks;
  started = performance.now();
  await page.locator('input[type=file]').first().setInputFiles([pdf,word,text]);
  const card = name => page.locator('.import-course-card').filter({hasText:name});
  const review = name => click(card(name).getByRole('button',{name:'Review required details'}));
  await review('studio.pdf');
  await page.getByRole('heading',{name:'When is this assessment due?'}).waitFor();
  await page.locator('.syllabus-region canvas:visible').waitFor();
  const cropHeight = await page.locator('.syllabus-region canvas').evaluate(canvas=>canvas.height);
  assert.ok(cropHeight>10&&cropHeight<440);
  assert.match(await page.locator('.resolution-quote').innerText(),/Project due November/);
  assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'When is this assessment due?');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await click(button('Open detailed editor'));
  await page.getByRole('navigation',{name:'Syllabus review sections'}).getByRole('button',{name:'Assessments'}).waitFor();
  await click(button('Return to syllabus review'));
  await fill(page.getByLabel('Or enter a value'), '2026-11-19');
  await click(button('Use this answer'));
  await page.getByRole('heading',{name:'What percentage is this worth?'}).waitFor();
  await click(button('Review later'));
  await click(button('Return to skipped questions'));
  await page.getByRole('heading',{name:'What percentage is this worth?'}).waitFor();
  await click(button('← Back to uploaded syllabi'));
  await review('biology.docx');
  await page.locator('.docx-source-excerpt .docx-source-highlight').waitFor();
  await click(button('Leave deadline unknown'));
  await page.getByRole('heading',{name:'What percentage is this worth?'}).waitFor();
  await click(button('← Back to uploaded syllabi'));
  await page.reload();
  await review('studio.pdf');
  await page.getByRole('heading',{name:'What percentage is this worth?'}).waitFor();
  await fill(page.getByLabel('Or enter a value'),'40');
  await click(button('Use this answer'));
  await click(button('← Back to uploaded syllabi'));
  await review('biology.docx');
  await page.getByRole('heading',{name:'What percentage is this worth?'}).waitFor();
  await click(button('Leave weight unknown'));
  await click(button('← Back to uploaded syllabi'));
  await review('source.txt');
  await fill(page.getByLabel('Course code'),'MEDI 102');
  await click(button('Use this answer'));
  await click(button('← Back to uploaded syllabi'));
  await click(button('Save 3 courses & continue'));
  await click(button('Skip timetable'));
  await click(button('Skip for now'));
  await page.getByRole('heading',{name:'Calendar',exact:true}).waitFor();
  const current=await call('getStudentContext');
  assert.equal(current.courses.length,3);
  assert.equal(current.sessions.length,0);
  assert.ok(current.assessments.some(item=>item.dueDate==='2026-11-19'&&item.weightPercent===40&&item.evidence?.length>=2));
  assert.ok(current.academicActivities.some(item=>item.title.toLowerCase()==='final exam'&&item.dueDate===null&&item.weightPercent===null));
  assert.equal(current.documents.length,3);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  assert.equal(fullDocumentOpens,0);
  console.log(JSON.stringify({session:'mobile PDF, DOCX, and text corrections',clicks:clicks-priorClicks,fills,fileSelections:1,fullDocumentOpens,cropHeight,maxWidth:390,ms:Math.round(performance.now()-started)}));
  await click(button('Settings'));
  await click(page.locator('.settings-page summary').filter({hasText:'Appearance'}));
  await page.getByRole('radio',{name:/Dark/}).check();
  assert.equal(await page.locator('html').getAttribute('data-appearance'),'dark');
  await page.reload();
  assert.equal(await page.locator('html').getAttribute('data-appearance'),'dark');
  await click(button('Courses'));
  await click(button('Add manually'));
  await fill(page.getByLabel('Course code',{exact:true}),'MANL 104');
  await fill(page.getByLabel('Course name',{exact:true}),'Independent research');
  await click(button('Save course'));
  await page.getByText('Independent research',{exact:true}).first().waitFor();
  assert.deepEqual(errors,[]);
  console.log(JSON.stringify({ settingsThemeSurvivesReload:true, manualCourseSaved:true, browserErrors:errors.length }));
  const interpretationTerm = await call('createSemester', {label:'Interpretation review', start:'2026-09-01', end:'2026-12-22'});
  await call('selectSemester', {id: interpretationTerm.id});
  await page.reload();
  const disputedFile = {
    name: 'ARCH 203 Fall 2026.pdf', mimeType: 'application/pdf',
    buffer: Buffer.from(positionedPdf([
      {text:'ARCH 202 - Design Workshop'},{text:'Instructor Information'},{text:'Alex Rivera'},
      {text:'Email: tutorial4@example.edu'},{text:'Office: North Hall 203'},{text:'Office Hours: Wednesday 12:30-1:30'},
      {text:'Late Assignments / Policy'},{text:'Late work loses 5% per day unless'},
      {text:'an extension has been arranged with the instructor.'},
    ]), 'base64'),
  };
  await page.locator('input[type=file]').first().setInputFiles(disputedFile);
  await review(disputedFile.name);
  await page.getByRole('heading', {name:'Which course code should be used?'}).waitFor();
  const choices = page.getByLabel('Choices from the review');
  assert.deepEqual(await choices.locator('option').allTextContents(), [
    'Choose a value', 'ARCH 202 · syllabus', 'ARCH 203 · filename',
  ]);
  await choices.selectOption({label:'ARCH 202 · syllabus'});
  await page.locator('.syllabus-region canvas:visible').waitFor();
  assert.match(await page.locator('.resolution-quote').innerText(), /ARCH 202 - Design Workshop/);
  await click(button('Use this answer'));
  await click(button('← Back to uploaded syllabi'));
  await click(button('Save 1 course & continue'));
  await click(button('Skip timetable'));
  await click(button('Skip for now'));
  await page.getByRole('heading', {name:'Calendar', exact:true}).waitFor();
  const imported = await call('getStudentContext');
  assert.equal(imported.courses[0].code, 'ARCH 202');
  assert.equal(imported.courses[0].details.term, 'Fall 2026');
  const contacts = imported.courses[0].details.people;
  assert.deepEqual(contacts.map(({name, email, office})=>[name, email, office]), [
    ['Alex Rivera', 'tutorial4@example.edu', 'North Hall 203'],
  ]);
  assert.ok(imported.academicActivities.some(activity =>
    activity.kind === 'officeHours' && activity.contactId === contacts[0].id && activity.optional && !activity.schedule));
  assert.ok(imported.documents[0].knowledge.some(note => note.kind === 'policy' &&
    note.text.includes('unless an extension has been arranged') && note.evidence.length === 2));
  assert.equal(imported.sessions.length, 0);
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({session:'mobile course-code evidence and academic notes', contacts:contacts.length,
    sourceOptions:2, persistedPolicy:true, studySessions:imported.sessions.length, browserErrors:errors.length}));
} finally {
  await browser?.close();
  if (server.exitCode === null) {
    const exited = new Promise(done => server.once('exit', done));
    server.kill();
    await exited;
  }
  const resolved = await realpath(temp);
  assert.equal(dirname(resolved), await realpath(tmpdir()));
  await rm(resolved, { recursive: true, force: true });
}
