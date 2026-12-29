import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { StudentContext } from '../shared/types';
import type { LmsReview } from '../shared/integrations';

const playwright = process.env.MOTION_PLAYWRIGHT_PATH ??
  'file:///C:/Users/Anthony/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs';
const edge = process.env.MOTION_BROWSER_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const { chromium } = await import(playwright);
const directory = await mkdtemp(join(tmpdir(), 'motion-integrations-browser-'));
const db = join(directory, 'db.json');
const port = Number(process.env.MOTION_INTEGRATION_TEST_PORT ?? 3499);
const url = `http://127.0.0.1:${port}`;
const companion = resolve('integrations/companion');
const server = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts', '--dev'], {
  stdio:'inherit', env:{ ...process.env, PORT:String(port), DB_PATH:db, UPLOAD_DIR:join(directory,'uploads') }
});
const exited = once(server, 'exit').catch(() => {});

async function api<T>(name: string, body: object = {}): Promise<T> {
  const response = await fetch(url + '/api/services/' + name, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body)
  });
  const result = await response.json();
  assert.ok(response.ok, JSON.stringify(result));
  return result.data;
}

try {
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt++) {
    if (await fetch(url + '/api/health').then(response => response.ok).catch(() => false)) { ready = true; break; }
    await delay(200);
  }
  assert.ok(ready, 'Isolated Motion app did not start');
  const context = await chromium.launchPersistentContext(join(directory,'chrome'), {
    headless:true, executablePath:edge, viewport:{ width:1360, height:900 },
    args:[`--disable-extensions-except=${companion}`, `--load-extension=${companion}`, '--disable-background-networking']
  });
  try {
    const errors: string[] = [];
    const page = context.pages()[0];
    page.on('pageerror', (error: Error) => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('button', { name:'Connections', exact:true }).click();
    assert.equal(await page.locator('html').getAttribute('data-appearance'), 'original');
    const schoolLogos = page.locator('.school-provider-logo img');
    assert.equal(await schoolLogos.count(), 4);
    assert.equal(await schoolLogos.evaluateAll((logos: HTMLImageElement[]) =>
      Promise.all(logos.map(logo => logo.decode())).then(() => logos.every(logo => logo.naturalWidth > 0))), true);
    await page.getByRole('button', { name:'Calendar and mail', exact:true }).click();
    const accounts = await page.getByRole('region', { name:'Calendar and mail accounts' }).boundingBox();
    const imports = await page.getByRole('region', { name:'Calendar files and links' }).boundingBox();
    assert.ok(accounts && imports && imports.y >= accounts.y + accounts.height, 'Calendar files and feeds follow account status');
    const feed = page.getByLabel('Calendar feed link', { exact:true });
    await feed.fill('webcal://calendar.example.edu/fall.ics');
    assert.equal(await page.getByRole('button', { name:'Review link once' }).isEnabled(), true);
    assert.equal(await page.getByRole('button', { name:'Subscribe', exact:true }).isEnabled(), true);
    await feed.clear();
    const old = await readFile(db);
    const date = (await api<StudentContext>('getStudentContext')).today.replaceAll('-','');
    const content = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Motion//Browser fixture//EN','BEGIN:VEVENT',
      'UID:browser-calendar','SUMMARY:Calendar lab tour',`DTSTART;VALUE=DATE:${date}`,'END:VEVENT','END:VCALENDAR',''].join('\r\n');
    await page.getByLabel('Calendar file', { exact:true }).setInputFiles({ name:'Browser fixture.ics', mimeType:'text/calendar', buffer:Buffer.from(content) });
    await page.getByRole('button',{ name:'Review events', exact:true }).click();
    const calendarReview = page.getByRole('dialog', { name: 'Calendar import review' });
    await calendarReview.locator('summary').filter({ hasText: 'New events' }).click();
    await page.getByText('Calendar lab tour',{ exact:true }).waitFor();
    assert.deepEqual(await readFile(db), old);
    await page.getByRole('button',{ name:'Save selected events' }).click();
    await page.getByText('1 saved.',{ exact:true }).waitFor();
    const stored = await api<StudentContext>('getStudentContext');
    assert.equal(stored.calendarImports?.[0].event.title, 'Calendar lab tour');
    assert.ok(!stored.commitments.some(row => row.title === 'Calendar lab tour'));
    await page.getByText('Save a selected class email', { exact:true }).click();
    await page.getByRole('combobox', { name:/^Mailbox\b/ }).selectOption('outlook-mail');
    await page.getByLabel('Subject', { exact:true }).fill('Class email fixture');
    await page.getByLabel('Excerpt or note', { exact:true }).fill('Bring the workbook.');
    await page.getByRole('button', { name:'Save to class updates', exact:true }).click();
    await page.getByText('Added to class updates.', { exact:true }).last().waitFor();
    assert.equal((await api<StudentContext>('getStudentContext')).integrationUpdates?.[0]?.title, 'Class email fixture');

    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker', { timeout:8000 });
    const pair = await api<{id:string;code:string}>('beginLmsImport',{ provider:'canvas' });
    const bridge = await worker.evaluate(async ({ root, token }: {root:string;token:string}) => {
      const headers = { Authorization:`Bearer ${token}`, 'Content-Type':'application/json' };
      const session = await fetch(root + '/api/integrations/lms/session', { method:'POST', headers, body:'{}' });
      const info = await session.json();
      if (!session.ok) return { status:session.status, info };
      const body = JSON.stringify({
        provider:'canvas', origin:'https://courses.example.edu', warnings:[],
        courses:[{ id:'browser-course', code:'LING 210', name:'Browser Syntax', items:[
          { id:'one',kind:'assignment',title:'Browser paper',dueAt:info.data.start + 'T18:00:00Z' }
        ] }]
      });
      const result = await fetch(root + '/api/integrations/lms/complete', { method:'POST', headers, body });
      return { status:result.status, info:await result.json() };
    }, { root:url, token:pair.code });
    assert.equal(bridge.status, 200, JSON.stringify(bridge.info));
    const review = await api<{courses:{name:string}[]}>('getLmsReview',{ pairId:pair.id });
    assert.equal(review.courses[0].name, 'Browser Syntax');

    const school = await context.newPage();
    const calls: string[] = [];
    const fixtures: Record<string, string | object> = {
      'canvas.school.test/': '<main><h1>Canvas</h1></main>',
      'canvas.school.test/api/v1/courses': [
        { id:1,name:'Current course',course_code:'LING 210',term:{ name:'Fall 2026' } },
        { id:2,name:'Prior course',course_code:'LING 110',term:{ start_at:'2020-09-01T00:00:00Z',end_at:'2020-12-31T00:00:00Z' } }
      ],
      'canvas.school.test/api/v1/users/self/profile': { id:11 },
      'canvas.school.test/api/v1/courses/1/assignments': [
        { id:1,name:'Current Canvas deadline',due_at:'2026-11-04T00:00:00Z' },
        { id:2,name:'Old Canvas deadline',due_at:'2021-11-04T00:00:00Z' }
      ],
      'canvas.school.test/api/v1/announcements': [],
      'd2l.school.test/': '<main><h1>Brightspace</h1></main>',
      'd2l.school.test/d2l/api/versions/': [{ ProductCode:'LP',LatestVersion:'1.51' },{ ProductCode:'LE',LatestVersion:'1.91' }],
      'd2l.school.test/d2l/api/lp/1.51/enrollments/myenrollments/': { Items:[
        { OrgUnit:{ Id:101,Code:'MATH 200',Name:'Current Brightspace' },Access:{ StartDate:'2026-09-01T00:00:00Z',EndDate:'2026-12-20T00:00:00Z' } }
      ] },
      'd2l.school.test/d2l/api/lp/1.51/users/whoami': { Identifier:'student' },
      'd2l.school.test/d2l/api/le/1.91/101/dropbox/folders/': [{ Id:12,Name:'Brightspace deadline',DueDate:'2026-10-25T13:00:00Z' }],
      'd2l.school.test/d2l/api/le/1.91/101/news/': [],
      'd2l.school.test/d2l/api/le/1.91/101/content/toc': { Modules: [] },
      'moodle.school.test/course/view.php': '<main><h1>Moodle Seminar</h1><li><a href="/mod/assign/view.php?id=51">Moodle paper</a><div data-region="due-date"><time datetime="2026-10-25T13:00:00Z"></time></div></li></main>',
      'blackboard.school.test/ultra/courses/_150_1/cl/outline': '<main><h1>Blackboard Seminar</h1><li><a href="/ultra/courses/_150_1/outline/assessment/_7_1">Blackboard paper</a><time data-date-type="due" datetime="2026-10-25T13:00:00Z"></time></li></main>'
    };
    await school.route('https://*.school.test/**', async (route: { request(): { url():string }; fulfill(input: object): Promise<void> }) => {
      const target = new URL(route.request().url());
      const key = target.hostname + target.pathname;
      calls.push(key);
      const value = fixtures[key];
      await route.fulfill(typeof value === 'string' ? { contentType:'text/html',body:value }
        : value ? { json:value } : { status:404,body:'Unexpected fixture request' });
    });
    for (const [provider, path, expected] of [
      ['canvas','canvas.school.test/','Current Canvas deadline'],
      ['brightspace','d2l.school.test/','Brightspace deadline'],
      ['moodle','moodle.school.test/course/view.php?id=150','Moodle paper'],
      ['blackboard','blackboard.school.test/ultra/courses/_150_1/cl/outline','Blackboard paper']
    ]) {
      await school.goto('https://' + path);
      await school.addScriptTag({ path:join(companion,'scan.js') });
      const result = await school.evaluate(async (providerId: string) => {
        const lms = (globalThis as typeof globalThis & {motionLms:{discover(input:object):Promise<{
          courses:{id:string;inTerm:boolean;otherTerm:boolean}[]
        }>;scan(input:object):Promise<{courses:{items:{title:string}[]}[]}>}}).motionLms;
        const session = { provider:providerId, semester:'Fall 2026', start:'2026-09-01', end:'2026-12-20', recent:'2026-10-01', timezone:'America/Toronto' };
        const catalog = await lms.discover(session);
        return await lms.scan({ session, catalog, courses:catalog.courses.filter(course => !course.otherTerm).slice(0,1) });
      }, provider);
      assert.deepEqual(result.courses[0].items.map((item: {title:string}) => item.title), [expected], provider);
    }
    assert.ok(!calls.some(path => /courses\/2\/|modules|download/.test(path)), 'Quick scan fetched excluded course details or downloaded materials');
    assert.equal(calls.filter(path => path.endsWith('/content/toc')).length, 1, 'Only the selected Brightspace course gets a syllabus search');
    fixtures['d2l.school.test/d2l/api/le/1.91/101/news/'] = [{
      Id: 8, Title: 'Brightspace deadline extension', StartDate: '2026-10-21T15:00:00Z', IsPublished: true,
      Body: { Text: 'Brightspace deadline is now due October 26. The drop box still shows October 25.' }
    }];
    fixtures['d2l.school.test/d2l/api/le/1.91/101/content/toc'] = {
      Modules: [{ Topics: [
        { TopicId: 18, Title: 'Reading for seminar', DueDate: '2026-10-24T14:00:00Z' },
        { TopicId: 19, Title: 'Course outline' },
        { TopicId: 20, Title: 'Hidden syllabus', IsHidden: true }
      ] }]
    };
    fixtures['d2l.school.test/d2l/api/le/1.91/101/grades/values/myGradeValues/'] = [{
      GradeObjectIdentifier: '17', GradeObjectName: 'Earlier assignment', DisplayedGrade: '80%',
      PointsNumerator: 8, LastModified: '2026-10-21T15:00:00Z',
      Comments: { Text: 'Strong opening.' }, PrivateComments: { Text: 'Private marker note.' }
    }];
    await api('setSimulatedClock', { now: '2026-10-22T15:00:00Z' });
    await page.reload();
    const brightspace = await api<{id:string;code:string}>('beginLmsImport', { provider:'brightspace' });
    await school.goto('https://d2l.school.test/');
    await school.addScriptTag({ path:join(companion,'scan.js') });
    const scan = await school.evaluate(async () => {
      const lms = (globalThis as typeof globalThis & {motionLms:{
        discover(input: object): Promise<{courses: object[]}>;
        scan(input: object): Promise<object>;
      }}).motionLms;
      const session = { provider:'brightspace', semester:'Fall 2026', start:'2026-09-01', end:'2026-12-20',
        recent:'2026-10-01', timezone:'America/Toronto' };
      const catalog = await lms.discover(session);
      return lms.scan({ session, catalog, courses:catalog.courses, includeMaterials:true, includeGrades:true });
    });
    assert.ok(!JSON.stringify(scan).includes('Private marker note.'));
    assert.ok(JSON.stringify(scan).includes('Course outline'));
    assert.ok(!JSON.stringify(scan).includes('Hidden syllabus'));
    const desktopHeaders = { Authorization:`Bearer ${brightspace.code}`, 'Content-Type':'application/json', 'X-Motion-Desktop':'school-import' };
    const endpoint = url + '/api/integrations/lms/complete';
    const body = JSON.stringify(scan);
    const rejected = await fetch(endpoint, { method:'POST', headers:{ ...desktopHeaders, Origin:'https://d2l.school.test' }, body });
    assert.equal(rejected.status, 403);
    const scanned = await fetch(endpoint, { method:'POST', headers:desktopHeaders, body });
    assert.equal(scanned.status, 200);
    const prepared = await api<LmsReview>('getLmsReview', { pairId:brightspace.id });
    await api('confirmLmsImport', {
      pairId:prepared.pairId, sourceRevision:prepared.sourceRevision,
      selections:prepared.courses.map(course => ({
        id:course.id, courseId:course.suggestedCourseId, code:course.code,
        items:course.items.filter(item => !item.saved && item.matches.length <= 1)
          .map(item => ({ id:item.id, matchId:item.matches[0]?.id }))
      }))
    });
    await page.reload();
    await page.getByRole('button', { name:'Today', exact:true }).click();
    const news = page.locator('.course-updates');
    await news.getByText('Brightspace deadline extension', { exact:true }).waitFor();
    await news.getByText('Reading for seminar', { exact:true }).waitFor();
    await news.getByText('Earlier assignment', { exact:true }).waitFor();
    await news.getByRole('button', { name:'Review deadline' }).click();
    await page.getByRole('heading', { name:/Current Brightspace/ }).waitFor();
    const afterNews = await api<StudentContext>('getStudentContext');
    assert.equal(afterNews.academicActivities?.find(row => row.title === 'Brightspace deadline')?.dueDate, '2026-10-25');
    assert.equal(afterNews.academicActivities?.find(row => row.title === 'Reading for seminar')?.workload?.activity, 'reading');
    assert.ok(afterNews.integrationUpdates?.some(row => row.kind === 'grade' && row.excerpt?.includes('Strong opening.')));
    assert.ok(afterNews.integrationUpdates?.some(row => row.kind === 'syllabus' && row.title === 'Course outline'));
    assert.deepEqual(errors, []);
    console.log('PASS: Edge calendar review, manual Outlook update, desktop scan transport, and four LMS fixtures with bounded syllabus discovery.');
  } finally {
    await context.close();
  }
} finally {
  server.kill();
  await exited;
  await rm(directory,{ recursive:true, force:true });
}
