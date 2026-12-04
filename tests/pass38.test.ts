import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { useTestInference, type InferenceTask } from '../server/ai/runtime';
import { openAcademicClock } from '../server/core/academicClock';
import { createFallDemo } from '../server/core/fallDemo';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { handleVoiceCommand } from '../server/features/accountability/assistant';
import { datesMentioned, resolveDate } from '../server/features/accountability/conversation/resolution';
import { academicOccurrences } from '../shared/academicCalendar';
import { localParts } from '../shared/calendarTime';

test('clock shifts and restarts preserve records and invalidate date-bound schedule reviews', async t => {
  const root=await mkdtemp(join(tmpdir(),'motion-clock-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const clockPath=join(root,'clock.json'), dbPath=join(root,'db.json');
  let real=Date.parse('2026-12-04T04:59Z');
  let clock=await openAcademicClock(clockPath,undefined,()=>real);
  const reopen=()=>openStore(dbPath,{seed:createFallDemo,clock:zone=>clock.snapshot(zone)});
  const store=await reopen();
  const services=createServices(store);
  const seed=store.read();
  assert.equal(seed.today,'2026-09-01');
  assert.equal(seed.clock?.instant,'2026-09-01T13:00:00.000Z');
  const course=await services.saveCourse({code:'HIST 2A03',name:'History',color:'#616182',difficulty:3,confidence:4,targetGrade:85});
  await services.saveAcademicActivity({activity:{courseId:course.id,kind:'lecture',title:'History lecture',confirmed:true,optional:false,
    schedule:{startDate:seed.semester.start,endDate:seed.semester.sessional!.teachingEnd,weekdays:[2],startTime:'09:30',endTime:'10:20'}}});
  const proposal=await services.generateSemesterPlan({start:seed.semester.start,end:seed.semester.end});
  const before=await readFile(dbPath,'utf8');
  for (const [date, expected] of [['2026-09-01',false],['2026-09-08',true],['2026-10-13',false],['2026-10-20',true],['2026-12-15',false]] as const) {
    await clock.change({mode:'simulation',date,time:'09:00'},seed.profile.timezone);
    const ctx=store.read();
    assert.equal(ctx.today,date);
    assert.equal(academicOccurrences(ctx,date,date).length>0,expected);
    assert.match((await services.getDailyBriefing({date:ctx.today})).text,new RegExp(date));
    assert.equal((await services.getAcademicProgress({})).completedMinutes,0);
  }
  await assert.rejects(()=>clock.change({mode:'simulation',date:'2026-03-08',time:'02:30'},seed.profile.timezone),/does not exist/);
  await clock.change({mode:'simulation',date:'2026-11-02',time:'09:00'},seed.profile.timezone);
  assert.equal(store.read().clock?.instant,'2026-11-02T14:00:00.000Z');
  clock=await openAcademicClock(clockPath,undefined,()=>real);
  assert.equal((await reopen()).read().today,'2026-11-02');
  await clock.change({mode:'real'},seed.profile.timezone);
  clock=await openAcademicClock(clockPath,undefined,()=>real);
  assert.equal((await reopen()).read().today,'2026-12-03');
  real+=60000;
  assert.equal(store.read().today,'2026-12-04');
  await clock.change({mode:'simulation'},seed.profile.timezone);
  assert.equal(store.read().today,'2026-11-02');
  await assert.rejects(()=>services.applyScheduleChanges({proposalId:proposal.id,approved:true}),/effective date changed/);
  assert.equal(await readFile(dbPath,'utf8'),before);
});

test('semester dates and commitment clarifications retain context without modifying an existing event', async t => {
  const root=await mkdtemp(join(tmpdir(),'motion-practical-dialogue-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=await openStore(join(root,'db.json'));
  const services=createServices(store);
  const original=store.read();
  const later={...original,today:'2026-12-03'};
  assert.deepEqual(datesMentioned('mechanics on October 19th is cancelled',later),['2026-10-19']);
  assert.equal(resolveDate(later,'the 22nd'),'2026-12-22');
  assert.equal(resolveDate(later,'tomorrow'),'2026-12-04');
  assert.deepEqual(datesMentioned('next Friday',later),[resolveDate(later,'next Friday')]);
  assert.deepEqual(datesMentioned('next Friday from 2 pm to 3 pm',later),[resolveDate(later,'next Friday')]);
  assert.deepEqual(datesMentioned('what classes do i have next week?',later),['2026-12-07']);
  const talk=(text:string)=>handleVoiceCommand(services,{text,sessionId:'practical'});
  assert.match((await talk('Mechanics on October 19th is cancelled. We can remove it.')).reply,/2026-10-19/);
  assert.match((await talk('mechanics')).reply,/Mechanics.*2026-10-19/);
  assert.match((await talk('i have a cafe shift on the 22nd')).reply,/start time.*2026-10-22/i);
  assert.match((await talk('new shift')).reply,/start time.*2026-10-22/i);
  assert.equal((await talk('6 pm to 9 pm')).mutated,true);
  assert.equal((await talk('add meeting with bob at 11:30 oct 20 2026')).mutated,false);
  assert.equal((await talk('45 minutes')).mutated,true);
  const state=store.read();
  assert.deepEqual(state.commitments.slice(0,original.commitments.length),original.commitments);
  const added=state.commitments.slice(original.commitments.length);
  assert.equal(added.length,2);
  assert.deepEqual(added.map(c=>localParts(Date.parse(c.start),state.profile.timezone).date),['2026-10-22','2026-10-20']);
  assert.equal(Date.parse(added[1].end)-Date.parse(added[1].start),45*60000);
});

test('a cancellation report resolves a date reply against saved candidates without more inference', async t => {
  const root = await mkdtemp(join(tmpdir(), 'motion-cancel-date-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const clock = await openAcademicClock(join(root, 'clock.json'));
  const store = await openStore(join(root, 'db.json'), { seed: createFallDemo, clock: zone => clock.snapshot(zone) });
  const services = createServices(store);
  const add = (title: string, date: string) => services.addCommitment({
    title, start: `${date}T00:30:00Z`, end: `${date}T02:00:00Z`
  });
  for (const date of ['2026-09-06', '2026-09-13', '2026-09-27', '2026-10-04']) await add('Café shift', date);
  const target = await add('Café shift', '2026-09-20'); // September 19 in Toronto
  await add('Volunteer meeting', '2026-09-21');
  const before = store.read();
  const calls: string[] = [];
  t.after(useTestInference({
    async generate<T>(task: InferenceTask<T>) {
      calls.push(task.name);
      if (task.name === 'conversation.route') return task.schema.parse({ intent: 'cancel_commitment' });
      if (task.name === 'conversation.policy') return task.schema.parse({ situation: 'definite_request_or_actual_report' });
      if (task.name === 'conversation.selection') return task.schema.parse({ replyType: 'answer' });
      throw new Error(`Unexpected inference task: ${task.name}`);
    }
  }));
  const talk = (text: string) => handleVoiceCommand(services, { text, sessionId: 'cancel-date' });
  const ask = await talk("my cafe shift om the 19th was cut so we're gonna have to remove it");
  assert.match(ask.reply, /Which commitment.*2 more/);
  assert.equal(store.read().revision, before.revision);
  assert.match((await talk('on September 20')).reply, /None of those commitments is on 2026-09-20/);
  assert.equal(store.read().revision, before.revision);
  const result = await talk('the 19th of september');
  assert.equal(result.mutated, true);
  assert.match(result.reply, /Cancelled "Café shift" on 2026-09-19/);
  assert.deepEqual(store.read().commitments, before.commitments.filter(event => event.id !== target.id));
  assert.deepEqual(store.read().logs, before.logs);
  assert.deepEqual(calls, ['conversation.route', 'conversation.policy']);

  await add('Café shift', '2026-09-13');
  const revision = store.read().revision;
  assert.match((await talk('review before saving: cancel my café shift')).reply, /Which commitment/);
  assert.match((await talk('September 12')).reply, /several commitments on 2026-09-12/);
  assert.equal(store.read().revision, revision);
  assert.match((await talk('first')).reply, /I selected.*Café shift/);
  const review = await talk('yes');
  assert.equal(review.status, 'needs_confirmation', review.reply);
  assert.equal(store.read().revision, revision);
});
