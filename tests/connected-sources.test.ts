import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openStore } from '../server/core/store';
import { classUpdates } from '../server/features/integrations/cloudSources';
import { calendarIntegrationServices } from '../server/features/integrations/calendarImport';
import { connectionServices, finishProviderConnection } from '../server/features/integrations/connections';
import { hasConnectionVault } from '../server/features/integrations/connectionVault';
import { courseConsolidationServices } from '../server/features/academic/courseConsolidation';
import { academicOccurrences } from '../shared/academicCalendar';
import { importedCourseCode } from '../shared/courseIdentity';
import { tableRegistrarTerms } from '../server/features/academic/registrarDates';
import { lmsBrowserSession, lmsImportServices, quietLmsSession, recordQuietLmsIssue, stageLmsScan, stageQuietLmsScan } from '../server/features/integrations/lmsImport';

test('LMS scans require a paired companion and explicit approval, and quiet sync remains read-only', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-10-19T15:00:00Z') });
  const directory = await mkdtemp(join(tmpdir(), 'motion-lms-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const service = lmsImportServices(store);
    const extension = 'chrome-extension://' + 'a'.repeat(32);
    const pair = await service.beginLmsImport({ provider:'canvas' });
    const auth = 'Bearer ' + pair.code;
    assert.throws(() => lmsBrowserSession(store, auth, 'https://school.example'), /invalid/i);
    assert.equal(lmsBrowserSession(store, auth, extension).provider, 'canvas');
    assert.throws(() => lmsBrowserSession(store, auth, 'chrome-extension://' + 'b'.repeat(32)), /invalid/i);
    const initial = store.read();
    const scan = {
      provider: 'canvas', origin: 'https://lms.example.edu', account:'fixture-student', watch:true, warnings:[],
      courses: [{ id:'current-course', code:'LING 210', name:'Syntax', items:[
        { id:'new', kind:'assignment', title:'Analysis paper', dueAt:'2026-11-07T00:00:00Z', link:'https://lms.example.edu/courses/1' },
        { id:'old', kind:'assignment', title:'Prior term', dueAt:'2019-11-07T00:00:00Z' },
        { id:'notice', kind:'announcement', title:'Reading update', postedAt:'2026-10-19T12:00:00Z', link:'https://untrusted.example/' }
      ] }]
    };
    const staged = stageLmsScan(store, scan, auth, extension);
    assert.ok('watch' in staged && staged.watch);
    assert.throws(() => stageLmsScan(store, scan, auth, extension), /invalid|used/i);
    const review = await service.getLmsReview({ pairId:pair.id });
    assert.ok(review);
    assert.deepEqual(store.read(), initial);
    assert.deepEqual(review.courses[0].items.map(item => [item.id,item.link]), [['new','https://lms.example.edu/courses/1'],['notice',undefined]]);
    await service.confirmLmsImport({ pairId:pair.id, sourceRevision:review.sourceRevision,
      selections:[{ id:'current-course', code:'LING 210', items:[{ id:'new' },{ id:'notice' }] }] });
    const after = store.read();
    const assignment = after.academicActivities?.find(item => item.title === 'Analysis paper');
    assert.equal(assignment?.dueDate, '2026-11-06');
    assert.equal(assignment?.weightPercent, null);
    assert.equal(after.integrationUpdates?.[0]?.title, 'Reading update');
    const quietToken = 'Bearer ' + staged.watch.token;
    t.mock.timers.tick(15 * 60_000 + 10);
    assert.equal(quietLmsSession(store, quietToken, extension).status, 'ready');
    recordQuietLmsIssue(store, { issue: 'sign-in' }, quietToken, extension);
    assert.equal((await service.listLmsWatches({}))[0].issue, 'sign-in');
    assert.throws(() => stageQuietLmsScan(store, { ...scan, account:'another-account' }, quietToken, extension), /approved LMS account/);
    const changed = structuredClone(scan);
    changed.courses[0].items[0].dueAt = '2026-11-10T00:00:00Z';
    stageQuietLmsScan(store, changed, quietToken, extension);
    assert.deepEqual(store.read(), after);
    const watch = (await service.listLmsWatches({}))[0];
    assert.equal(watch.issue, undefined);
    const next = await service.getLmsReview({ pairId:watch.reviewId! });
    assert.equal(next?.courses[0].items[0].matches[0].dueDate, '2026-11-06');
    await service.confirmLmsImport({ pairId:watch.reviewId!, sourceRevision:next!.sourceRevision,
      selections:[{ id:'current-course', items:[{ id:'new', matchId:assignment!.id, changeDate:true }] }] });
    assert.equal(store.read().academicActivities?.find(item => item.id === assignment?.id)?.dueDate, '2026-11-09');
    await service.updateLmsWatch({ id:watch.id, action:'disconnect' });
    assert.equal(quietLmsSession(store, quietToken, extension).status, 'stop');
  } finally { await rm(directory, { recursive:true, force:true }); }
});

test('a reviewed LMS duplicate consolidates related records without changing class times, deadlines or study history', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-lms-merge-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const sourceId = 'lms-fixture', targetId = 'syllabus-fixture';
    await store.mutate(state => {
      const sample = state.courses[0];
      state.courses.push(
        { ...sample, id: sourceId, code: 'STAT_2A03_instructor_2269', name: 'Probability' },
        { ...sample, id: targetId, code: 'STAT 2A03', name: 'Probability and Statistics' }
      );
      state.goals.push({ id: 'lms-goal', courseId: sourceId, targetGrade: 80, weeklyMinutes: 180 });
      state.assessments.push({ id: 'syllabus-paper', courseId: targetId, title: 'Analysis paper', dueDate: '2026-11-06', gradePercent: null, weightPercent: 20 });
      (state.academicActivities ??= []).push(
        { id: 'lms-paper', courseId: sourceId, kind: 'assessment', title: 'Analysis Paper', confirmed: true, optional: false, dueDate: '2026-11-06', weightPercent: null },
        { id: 'lms-lecture', courseId: sourceId, kind: 'lecture', title: 'Lecture', confirmed: true, optional: false,
          schedule: { startDate: state.semester.start, endDate: state.semester.end, weekdays: [1], startTime: '12:30', endTime: '13:20' } }
      );
      state.academicActivities.push({ id: 'syllabus-lecture', courseId: targetId, kind: 'lecture', title: 'Lecture', confirmed: true, optional: false,
        schedule: { startDate: state.semester.start, endDate: state.semester.end, weekdays: [1], startTime: '13:30', endTime: '14:20' } });
      (state.academicExceptions ??= []).push({ id: 'lms-cancellation', courseId: sourceId, title: 'Lecture cancelled',
        kind: 'cancellation', startDate: '2026-10-19', endDate: '2026-10-19' });
      state.documents.push({ id: 'lms-doc', courseId: sourceId, title: 'Course outline', filename: 'outline.pdf', size: 100, uploadedAt: '2026-10-19T12:00:00Z' });
      state.sessions.push({ id: 'lms-study', courseId: sourceId, mode: 'timed', start: '2026-10-19T19:00:00Z', end: '2026-10-19T19:30:00Z',
        date: '2026-10-19', durationMinutes: 30, status: 'completed', title: 'Course review' });
      state.lmsImports = [{ id: 'lms-receipt', courseId: sourceId, assignments: { paper: { id: 'lms-paper', sourceDueDate: '2026-11-06' } } }];
      state.integrationUpdates = [{ id: 'lms-update', courseId: sourceId, assessmentId: 'lms-paper', title: 'Analysis paper', provider: 'brightspace', kind: 'assignment' }];
    });
    const before = store.read();
    const service = courseConsolidationServices(store);
    const request = { semesterId: before.semester.id, sourceRevision: before.revision, importedCourseId: sourceId, savedCourseId: targetId };
    await assert.rejects(service.consolidateImportedCourse({ ...request, sourceRevision: before.revision - 1 }), /semester changed/i);
    assert.deepEqual(store.read(), before);
    assert.equal((await service.consolidateImportedCourse(request)).id, targetId);
    const after = store.read();
    assert.equal(after.courses.some(course => course.id === sourceId), false);
    assert.equal(after.courseConsolidations?.[0]?.course.id, sourceId);
    assert.equal(after.courseConsolidations?.[0]?.archivedFacts[0]?.id, 'lms-paper');
    assert.equal(after.documents.find(doc => doc.id === 'lms-doc')?.courseId, targetId);
    assert.equal(after.lmsImports?.[0]?.assignments.paper.id, 'syllabus-paper');
    assert.equal(after.integrationUpdates?.[0]?.assessmentId, 'syllabus-paper');
    assert.ok(after.academicExceptions?.find(row => row.id === 'lms-cancellation')?.activityIds?.includes('lms-lecture'));
    assert.deepEqual(after.sessions.find(row => row.id === 'lms-study'), { ...before.sessions.find(row => row.id === 'lms-study'), courseId: targetId });
    assert.deepEqual(after.assessments, before.assessments);
    assert.deepEqual(after.logs, before.logs);
    const times = (state: typeof before) => academicOccurrences(state, state.semester.start, state.semester.end).map(row => [row.id, row.start, row.end]);
    assert.deepEqual(times(after), times(before));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('LMS keys and registrar ranges decode without guessing a date or a course', () => {
  assert.equal(importedCourseCode('STAT_2A03_instructor_2269'), 'STAT 2A03');
  assert.equal(importedCourseCode('Probability and Statistics'), undefined);
  const html = '<h3>Fall/winter term 2026-27</h3><table><tr><th>Item</th><th>Fall Term</th><th>Winter Term</th></tr>' +
    '<tr><td>Classes begin</td><td>Tuesday, September 8</td><td>Monday, January 4 <em>Note: placement starts December 30</em></td></tr>' +
    '<tr><td>Final examinations</td><td>Friday, December 11 to December&nbsp;23</td><td>April 9&ndash;22</td></tr></table>';
  assert.deepEqual(tableRegistrarTerms(html, 'mcmaster', 2026, 'https://registrar.example.edu').map(({ start, end }) => [start, end]),
    [['2026-09-08', '2026-12-23'], ['2027-01-04', '2027-04-22']]);
  assert.deepEqual(tableRegistrarTerms(html, 'mcmaster', 2027, 'https://registrar.example.edu'), []);
});

test('Microsoft consent stages private calendar events for review and keeps credentials out of academic records', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-oauth-'));
  const previous = process.env.MOTION_MICROSOFT_CLIENT_ID;
  process.env.MOTION_MICROSOFT_CLIENT_ID = 'motion-fixture-client';
  t.after(() => {
    if (previous === undefined) delete process.env.MOTION_MICROSOFT_CLIENT_ID;
    else process.env.MOTION_MICROSOFT_CLIENT_ID = previous;
  });
  const calendarCalls: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, options?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'login.microsoftonline.com') {
      const body = options?.body as URLSearchParams;
      assert.equal(body.get('code'), 'fixture-code');
      assert.ok(body.get('code_verifier'));
      return Response.json({ access_token:'fixture-access-token', refresh_token:'fixture-refresh-token', expires_in:3600 });
    }
    assert.equal(url.hostname, 'graph.microsoft.com');
    if (url.pathname === '/v1.0/me') return Response.json({ id:'account', mail:'student@example.edu' });
    if (url.pathname.endsWith('/calendars')) return Response.json({ value:[{ id:'selected', name:'Selected calendar' }] });
    calendarCalls.push(url);
    return Response.json({ value:[
      { id:'event', subject:'Office hour', start:{ dateTime:'2026-10-20T15:00:00' }, end:{ dateTime:'2026-10-20T16:00:00' } },
      { id:'old', subject:'Earlier year', start:{ dateTime:'2021-10-20T15:00:00' }, end:{ dateTime:'2021-10-20T16:00:00' } }
    ] });
  });
  try {
    const file = join(directory, 'db.json');
    const store = await openStore(file);
    const api = connectionServices(store);
    const initial = await readFile(file);
    const auth = new URL((await api.connectOAuth({ provider:'outlook-calendar' })).url);
    const state = auth.searchParams.get('state');
    const callback = new URL(auth.searchParams.get('redirect_uri')!);
    assert.equal(auth.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(auth.searchParams.get('scope')?.includes('Calendars.ReadBasic'));
    await assert.rejects(finishProviderConnection(store, 'lms.example.edu', state, 'fixture-code'), /fresh connection/);
    await finishProviderConnection(store, callback.host, state, 'fixture-code');
    await assert.rejects(finishProviderConnection(store, callback.host, state, 'fixture-code'), /fresh connection/);
    const source = (await api.listConnections({})).sources[0];
    assert.equal(source.name, 'student@example.edu');
    assert.doesNotMatch(JSON.stringify(source), /fixture-access-token|fixture-refresh-token/);
    if (hasConnectionVault) {
      assert.doesNotMatch((await readFile(join(directory, 'integration-vault', source.id + '.bin'))).toString('utf8'), /fixture-refresh-token/);
    }
    await api.configureConnection({ id:source.id, targets:['selected'], courseIds:[], senders:[], paused:false });
    await api.syncConnections({ auto:true });
    assert.equal(calendarCalls.length, 0);
    await api.syncConnection({ id:source.id });
    assert.equal(calendarCalls[0].pathname, '/v1.0/me/calendars/selected/calendarView');
    assert.ok(calendarCalls[0].searchParams.has('startDateTime'));
    const preview = await api.reviewConnectedCalendar({ id:source.id });
    assert.deepEqual(preview.events.map(event => event.title), ['Office hour']);
    assert.deepEqual(await readFile(file), initial);
    await calendarIntegrationServices(store).confirmCalendarImport({
      previewId:preview.id, semesterId:preview.semesterId, sourceRevision:preview.sourceRevision,
      mode:'display', eventIds:preview.events.map(event => event.id)
    });
    assert.ok(store.read().integrationsActivated?.includes(source.id));
    await api.disconnectConnection({ id:source.id });
    assert.equal((await api.listConnections({})).sources.length, 0);
    assert.equal(store.read().calendarImports?.[0]?.event.title, 'Office hour');
  } finally { await rm(directory, { recursive:true, force:true }); }
});

test('class mail limits retained evidence to chosen course codes and senders near the selected term', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'motion-course-mail-'));
  try {
    const store = await openStore(join(directory, 'db.json'));
    const state = store.read();
    const course = state.courses[0];
    const updates = classUpdates('gmail', 'student@example.edu', [
      { id:'old', subject:`${course.code} quiz`, postedAt:'2020-10-19T20:00:00Z' },
      { id:'course', subject:`${course.code} quiz`, postedAt:'2026-10-19T15:00:00Z', excerpt:'Check the deadline in the LMS.' },
      { id:'unrelated', subject:'Weekend', postedAt:'2026-10-19T15:00:00Z', sender:'friend@example.edu' },
      { id:'sender', subject:'Revised class announcement', postedAt:'2026-10-19T15:00:00Z', sender:'Instructor <instructor@example.edu>' }
    ], { targets:[], courseIds:[course.id], senders:['instructor@example.edu'], paused:false }, state);
    assert.deepEqual(updates.map(update => update.courseId), [course.id, undefined]);
    const api = connectionServices(store);
    const selected = { provider:'gmail' as const, revision:state.revision, courseId:course.id, receivedDate:state.today,
      subject:'Course notes', link:'https://mail.google.com/mail/u/0/#inbox/example' };
    await assert.rejects(api.saveSelectedClassEmail({ ...selected, link:'https://example.edu/unverified' }), /selected mail provider/);
    await assert.rejects(api.saveSelectedClassEmail({ ...selected, receivedDate:'2020-01-01' }), /active semester/);
    assert.deepEqual(await api.saveSelectedClassEmail(selected), { saved:true });
    assert.deepEqual(await api.saveSelectedClassEmail({ ...selected, revision:store.read().revision }), { saved:false });
    assert.equal(store.read().integrationUpdates?.[0]?.title, 'Course notes');
    assert.deepEqual(store.read().assessments, state.assessments);
  } finally { await rm(directory, { recursive:true, force:true }); }
});
