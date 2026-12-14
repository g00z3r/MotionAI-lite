import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { schemas } from '../server/core/validation';
import { createLegacyDemo } from './legacy-demo';

async function openTimedFixture(path: string) {
  const store = await openStore(path);
  const fixture = createSeed(null);
  await store.mutate(state=>{
    state.profile = fixture.profile;
    state.sessions = fixture.sessions;
    state.logs = fixture.logs;
  });
  return store;
}

test('check-in persists, approval protects history, and stale proposals cannot apply', async () => {
  const directory=await mkdtemp(join(tmpdir(),'motion-test-'));
  try {
    const path=join(directory,'db.json');
    const store=await openTimedFixture(path); const services=createServices(store);
    const before=store.read();
    const missed=before.sessions.find(s=>s.date===before.today && s.status==='planned')!;
    const result=await services.submitCheckIn({date:before.today,confidence:{calculus:1},note:'Missed study',reports:[{sessionId:missed.id,actualMinutes:0,status:'missed',outcome:'skipped'}]});
    assert.equal(store.read().courses[0].confidence,1);
    assert.equal(result.proposal.severity,'major');
    assert.deepEqual(store.read().sessions.filter(s=>s.id!==missed.id),before.sessions.filter(s=>s.id!==missed.id));
    await assert.rejects(services.applyScheduleChanges({proposalId:result.proposal.id,approved:false}),/Approve/);
    await services.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
    assert.equal(store.read().sessions.find(s=>s.id===missed.id)?.status,'missed');
    assert.ok(!store.read().sessions.some(s=>s.title==='Catch-up study'));
    await services.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
    assert.deepEqual(store.read().sessions.filter(s=>s.status==='completed'),before.sessions.filter(s=>s.status==='completed'));
    assert.deepEqual(store.read().logs.slice(0,before.logs.length),before.logs);
    const stale=await services.previewScheduleChanges({reason:'test stale'});
    await services.updateStudentProfile({patch:{name:'Alex Updated'}});
    await assert.rejects(services.applyScheduleChanges({proposalId:stale.id,approved:true}),/State changed/);
    const reopened=await openStore(path);
    assert.equal(reopened.read().profile.name,'Alex Updated');
    assert.equal(reopened.read().checkIns.length,1);
    const snapshot=store.read();
    await assert.rejects(services.submitCheckIn({date:before.today,confidence:{unknown:1},note:'invalid',reports:[]}),/Course was not found/);
    assert.deepEqual(store.read(),snapshot,'failed compound check-in rolls back');
  } finally { await rm(directory,{recursive:true,force:true}); }
});
test('all current contracts are wired and callable; inputs reject invalid values', async () => {
  const directory=await mkdtemp(join(tmpdir(),'motion-contract-'));
  try {
    const services=createServices(await openStore(join(directory,'db.json')));
    assert.deepEqual(Object.keys(services).sort(),Object.keys(schemas).sort());
    const context=await services.getStudentContext({});
    assert.equal(context.courses.length,4);
    const today=context.sessions.filter(s=>s.date===context.today && s.status==='planned');
    assert.ok(today.length>0);
    assert.equal((await services.getSchedule({start:context.today,end:context.today})).sessions.length,today.length);
    assert.equal((await services.getAcademicProgress({})).completedMinutes,context.logs.reduce((n,l)=>n+l.actualMinutes,0));
    assert.equal((await services.getDailyBriefing({date:context.today})).plannedMinutes,today.reduce((n,s)=>n+s.durationMinutes,0));
    await assert.rejects(services.importSyllabus({filename:'sample.pdf',pdfBase64:'JVBERi0='}), /PDF|valid/i);
    await services.updateStudentProfile({patch:{preferredSessionMinutes:30}});
    await services.updateAvailability({availability:context.availability});
    assert.equal((await services.recordGrade({assessmentId:'quiz-calculus',gradePercent:88})).gradePercent,88);
    await services.updateAcademicGoal({goalId:'goal-calculus',targetGrade:90,weeklyMinutes:300});
    assert.equal((await services.logStudySession({sessionId:today[0].id,actualMinutes:40,status:'completed'})).actualMinutes,40);
    assert.equal((await services.generateSemesterPlan({start:context.profile.semesterStart,end:context.profile.semesterEnd})).status,'pending');
    assert.equal(schemas.recordGrade.safeParse({assessmentId:'quiz-calculus',gradePercent:101}).success,false);
    assert.equal(schemas.getSchedule.safeParse({start:'2026-10-30',end:'2026-10-01'}).success,false);
    assert.equal(schemas.logStudySession.safeParse({sessionId:'x',actualMinutes:20,status:'missed'}).success,false);
  } finally { await rm(directory,{recursive:true,force:true}); }
});


test('legacy migration, semester isolation and file edits preserve existing records',async()=>{
 const {writeFile,readFile}=await import('node:fs/promises');const {createSeed}=await import('../server/core/seed');
 const directory=await mkdtemp(join(tmpdir(),'motion-migration-'));
 try{
 const path=join(directory,'db.json');const seed=createSeed();const legacy={...seed} as Partial<typeof seed>;delete legacy.semester;delete legacy.documents;await writeFile(path,JSON.stringify(legacy));
 const store=await openStore(path);const services=createServices(store);const fall=store.read();assert.deepEqual(fall.logs,seed.logs);
 const winter=await services.createSemester({label:'Winter 2027',start:'2027-01-04',end:'2027-04-30'});await services.selectSemester({id:winter.id});
 assert.equal(store.read().courses.length,0);assert.equal((await services.getAcademicProgress({})).averageGrade,0);assert.match((await services.getDailyBriefing({date:'2027-01-04'})).text,/adding a course/);
 const staleServices=createServices(store.scope(fall.semester.id));await assert.rejects(staleServices.saveCourse({name:'Wrong term',code:'X',color:'#123456',difficulty:2,confidence:3,targetGrade:80}),/Semester changed/);
 const course=await services.saveCourse({name:'Chemistry',code:'CHEM 101',color:'#123456',difficulty:3,confidence:3,targetGrade:85});
 const assessment=await services.saveAssessment({courseId:course.id,title:'Lab report',dueDate:'2027-02-01',weightPercent:20});await services.saveAssessment({...assessment,dueDate:'2027-02-08'});
 const doc=await services.saveDocument({courseId:course.id,title:'Syllabus',filename:'sample.txt',base64:Buffer.from('Original').toString('base64')});
 await services.saveDocument({id:doc.id,courseId:course.id,title:'Updated syllabus',filename:'replacement.txt',base64:Buffer.from('Replacement').toString('base64')});
 assert.equal(store.read().documents[0].filename,'replacement.txt');assert.equal(await readFile(join(store.uploadDirectory,(store.read().documents[0] as typeof doc & {blob:string}).blob),'utf8'),'Replacement');await services.removeDocument({id:doc.id});assert.equal(store.read().assessments.length,1);
 await assert.rejects(services.updateAvailability({availability:[{id:'1',weekday:1,startTime:'14:00',endTime:'16:00'},{id:'2',weekday:1,startTime:'15:00',endTime:'17:00'}]}),/overlap/);
 await services.selectSemester({id:fall.semester.id});assert.deepEqual(store.read().logs,fall.logs);assert.deepEqual(store.read().courses,fall.courses);
 const reopened=await openStore(path);await reopened.select(winter.id);assert.equal(reopened.read().assessments[0].dueDate,'2027-02-08');assert.equal(JSON.parse(await readFile(path,'utf8')).version,2);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('hourly layout uses local time, separates flexible tasks and lays out overlaps',async()=>{
 const {timedBlocks}=await import('../src/features/academic-ui/calendarLayout');const s=createLegacyDemo();
 const blocks=timedBlocks(s,'2026-10-19');assert.equal(blocks.length,4);assert.equal(blocks[0].start,14*60);assert.equal(blocks[0].end,14*60+45);
 assert.equal(timedBlocks(s,'2026-10-20').some(b=>b.kind==='Study'),false);
 s.commitments.push({id:'overlap',title:'Meeting',start:'2026-10-19T18:15:00Z',end:'2026-10-19T19:00:00Z'});
 const overlap=timedBlocks(s,'2026-10-19');assert.equal(overlap.find(b=>b.id==='today-calculus')?.lanes,2);assert.equal(overlap.find(b=>b.id==='overlap')?.lane,1);
 s.commitments.push({id:'overnight',title:'Travel',start:'2026-10-19T23:00:00-04:00',end:'2026-10-20T01:00:00-04:00'});
 assert.equal(timedBlocks(s,'2026-10-19').find(b=>b.id==='overnight')?.end,1440);assert.equal(timedBlocks(s,'2026-10-20').find(b=>b.id==='overnight')?.start,0);
});

test('calendar views separate untimed items and rebuild lanes for visible event types', () => {
 const s = createLegacyDemo();
 s.commitments.push(
  {id:'overlap-work',title:'Short shift',category:'work',start:'2026-10-19T14:00:00-04:00',end:'2026-10-19T14:30:00-04:00'},
  {id:'day-off',title:'Time off',category:'timeOff',allDay:true,start:'2026-10-20T00:00:00-04:00',end:'2026-10-21T00:00:00-04:00'}
 );
 s.assessments.push({id:'essay',courseId:'calculus',title:'Essay',dueDate:'2026-10-20',weightPercent:10,gradePercent:null});
 const withWork = calendarEntries(s, '2026-10-19', new Set(['study','work']));
 assert.equal(withWork.find(entry => entry.id === 'today-calculus')?.block?.lanes, 2);
 assert.equal(calendarEntries(s, '2026-10-19', new Set(['study']))[0].block?.lanes, 1);
 const tuesday = calendarEntries(s, '2026-10-20', new Set(['study','deadline','personal']));
 assert.equal(tuesday.find(entry => entry.id === 'essay')?.block, undefined);
 assert.equal(tuesday.find(entry => entry.id === 'day-off')?.allDay, true);
 assert.equal(tuesday.find(entry => entry.id === 'future-calculus')?.duration, 60);
 assert.equal(tuesday.filter(entry => entry.id === 'seminar').length, 1);
 const friday = calendarEntries(s, '2026-10-23', new Set(['deadline']));
 assert.equal(friday.filter(entry => entry.id === 'midterm-calculus').length, 1);
 assert.equal(friday.find(entry => entry.id === 'midterm-calculus')?.block?.start, 10 * 60);
});

test('commitments validate timestamps, persist in the active semester and preserve schedules',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'motion-commitment-'));
 try{
  const path=join(directory,'db.json');const store=await openTimedFixture(path);const services=createServices(store);const before=store.read();
  const input={title:'  Campus shift  ',start:'2026-10-22T14:00:00-04:00',end:'2026-10-22T16:00:00-04:00'};
  const saved=await services.addCommitment(input);assert.ok(saved.id);assert.equal(saved.title,'Campus shift');
  assert.ok((await services.getSchedule({start:'2026-10-22',end:'2026-10-22'})).commitments.some(c=>c.id===saved.id));
  assert.deepEqual(store.read().sessions,before.sessions);assert.deepEqual(store.read().logs,before.logs);
  const snapshot=store.read();
  for(const invalid of [{...input,title:' '},{...input,start:'2026-10-22T14:00:00'},{...input,end:'2026-10-22T17:00:00Z'}])await assert.rejects(services.addCommitment(invalid));
  assert.deepEqual(store.read(),snapshot);
  const other=await services.createSemester({label:'Winter 2027',start:'2027-01-01',end:'2027-04-30'});await services.selectSemester({id:other.id});assert.equal(store.read().commitments.length,0);
  await assert.rejects(createServices(store.scope(before.semester.id)).addCommitment(input),/Semester changed/);
  await services.selectSemester({id:before.semester.id});const reopened=await openStore(path);assert.ok(reopened.read().commitments.some(c=>c.id===saved.id));
 }finally{await rm(directory,{recursive:true,force:true});}
});


import { createSeed } from '../server/core/seed';
import { calendarEntries, timedBlocks } from '../src/features/academic-ui/calendarLayout';
import { allocate, priority, validateSchedule } from '../server/features/academic/engine';
import { preview, apply } from '../server/features/academic/services';
import type { StudentContext, ScheduleChangeProposal, StudySession } from '../shared/types';
function smallState(): StudentContext {
  const s=createLegacyDemo(); s.sessions=[]; s.logs=[]; s.commitments=[];
  s.profile.semesterEnd='2026-10-25'; s.profile.preferredSessionMinutes=45;
  s.availability=Array.from({length:7},(_,i)=>({id:String(i),weekday:i+1,startTime:'14:00',endTime:'16:00'}));
  return s;
}
function commitDraft(s: StudentContext, p: ScheduleChangeProposal, approved=true) { s.revision++; return apply(s,p.id,approved); }

test('weighted allocations are deterministic, fair, capacity-aware and respect priority signals',()=>{
  const s=smallState();
  s.commitments=[{id:'work',title:'Work',start:'2026-10-19T14:00:00-04:00',end:'2026-10-19T15:00:00-04:00'}];
  const a=allocate(s,s.today,s.profile.semesterEnd), b=allocate(structuredClone(s),s.today,s.profile.semesterEnd);
  assert.deepEqual(a,b); assert.ok(a.unscheduledMinutes>0);
  assert.ok(s.courses.every(c=>a.sessions.some(x=>x.courseId===c.id)));
  validateSchedule(s,a.sessions,new Set(a.sessions.map(x=>x.date)));
  const c=s.courses[0], baseline=priority(s,c,s.today);
  assert.ok(priority(s,{...c,difficulty:5},s.today)>baseline);
  assert.ok(priority(s,{...c,confidence:1},s.today)>baseline);
  assert.ok(priority(s,{...c,currentGrade:40},s.today)>baseline);
  s.assessments.find(a=>a.id==='midterm-calculus')!.dueDate=s.today;
  assert.ok(priority(s,c,s.today)>baseline);
  const noRoom=structuredClone(s);noRoom.availability=[];
  const blocked=allocate(noRoom,s.today,s.profile.semesterEnd);
  assert.equal(blocked.sessions.length,0);
  assert.equal(blocked.unscheduledMinutes,blocked.studyShortfalls.reduce((n,row)=>n+row.minutes,0));
  assert.ok(blocked.studyShortfalls.some(item=>item.assessmentId==='midterm-calculus'));
});

test('missed optional review and shortened study never create recovery debt',()=>{
  const s=smallState();s.goals.forEach(g=>g.weeklyMinutes=0);s.assessments=[];
  s.sessions=[{id:'short',courseId:'calculus',date:s.today,durationMinutes:45,status:'completed',mode:'flexible',title:'Study'}, {id:'miss',courseId:'cs',date:'2026-10-18',durationMinutes:30,status:'missed',mode:'flexible',title:'Study'}];
  s.logs=[{id:'short-log',sessionId:'short',date:s.today,actualMinutes:20,status:'completed'}, {id:'miss-log',sessionId:'miss',date:s.today,actualMinutes:0,status:'missed'}];
  const history=structuredClone(s.sessions), logs=structuredClone(s.logs);
  const p=preview(s,'reports');assert.deepEqual(s.sessions,history);assert.equal(p.changes.length,0);
  commitDraft(s,p);
  assert.deepEqual(s.sessions.slice(0,2),history);assert.deepEqual(s.logs,logs);
  assert.equal(preview(s,'same state').changes.length,0);
});

test('minor moves, major approval, nullable changes, idempotency and atomic validation',()=>{
  const s=smallState();s.goals.forEach(g=>g.weeklyMinutes=0);s.assessments=[];
  const original: StudySession={id:'move',courseId:'calculus',date:'2026-10-20',mode:'timed',start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T14:45:00-04:00',durationMinutes:45,status:'planned',title:'Study'};
  s.sessions=[original];
  // Shift availability and explicitly move the session 15 minutes.
  s.profile.semesterStart='2026-10-20';s.profile.semesterEnd='2026-10-20';
  s.goals[0].weeklyMinutes=45*7;
  s.availability=[{id:'tue',weekday:2,startTime:'14:15',endTime:'15:00'}];
  const p=preview(s,'availability',{moves:[{sessionId:original.id,start:'2026-10-20T14:15:00-04:00',end:'2026-10-20T15:00:00-04:00'}]});assert.equal(p.severity,'minor');assert.equal(p.changes.length,1);
  commitDraft(s,p,false);assert.equal(s.sessions[0].id,'move');assert.equal(p.status,'applied');
  apply(s,p.id,false);assert.equal(s.sessions.length,1);
  const remove=preview(s,'remove'); // Set goal to zero to produce a removal.
  s.goals[0].weeklyMinutes=0;
  const removal=preview(s,'no remaining goal');s.revision++;
  assert.throws(()=>apply(s,removal.id,false),/Approve/);apply(s,removal.id,true);s.revision++;assert.equal(s.sessions.length,0);
  assert.throws(()=>apply(s,remove.id,true),/State changed/);
  const invalid: ScheduleChangeProposal={id:'bad',sourceRevision:s.revision,reason:'bad',severity:'major',status:'pending',unscheduledMinutes:0,changes:[{id:'bad-change',sessionId:'new',before:null,after:{...original,id:'new'},reason:'bad'}]};
  s.proposals.push(invalid);const before=structuredClone(s.sessions);
  assert.throws(()=>apply(s,'bad',true),/overlap|availability/);assert.deepEqual(s.sessions,before);assert.equal(invalid.status,'pending');
});

test('semester range uses the shared allocator and regeneration adds no duplicates',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'motion-engine-'));
  try {
    const store=await openTimedFixture(join(directory,'db.json'));const services=createServices(store);
    await store.mutate(s=>{ s.sessions=s.sessions.filter(item=>item.status!=='planned'); });
    const p=await services.generateSemesterPlan({start:'2026-10-22',end:'2026-10-24'});
    assert.ok(p.changes.length>0);
    assert.ok(p.changes.every(c=>!c.after || c.after.date>='2026-10-22' && c.after.date<='2026-10-24'));
    await assert.rejects(services.applyScheduleChanges({proposalId:p.id,approved:false}),/Approve/);
    await services.applyScheduleChanges({proposalId:p.id,approved:true});
    const again=await services.generateSemesterPlan({start:'2026-10-22',end:'2026-10-24'});
    assert.equal(again.changes.length,0);assert.equal(again.severity,'minor');
    await services.applyScheduleChanges({proposalId:again.id,approved:false});
    const {name,preferredSessionMinutes,studyPreference}=store.read().profile;
    const reduced=await services.saveStudyPreferences({profile:{name,preferredSessionMinutes,studyPreference,classGapStudy:{enabled:false}},availability:[]});
    assert.equal(reduced.length,0);
    const preview=await services.previewScheduleChanges({reason:'Availability changed'});
    assert.ok(preview.unscheduledMinutes>0);assert.equal(preview.severity,'major');
    await services.applyScheduleChanges({proposalId:preview.id,approved:true});
    assert.equal(store.read().sessions.filter(x=>x.status==='planned' && x.date>=store.read().today).length,0);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('fragmented capacity respects real breaks and local timezone survives DST',()=>{
  const s=smallState();s.courses=s.courses.slice(0,1);s.goals=s.goals.slice(0,1);s.goals[0].weeklyMinutes=0;
  s.today='2026-11-02';s.profile.semesterStart=s.today;s.profile.semesterEnd=s.today;
  s.assessments=[{id:'due',courseId:s.courses[0].id,title:'Assignment',dueDate:s.today,weightPercent:15,gradePercent:null,estimatedStudyMinutes:50}];
  s.availability=[{id:'mon',weekday:1,startTime:'14:00',endTime:'15:00'}];
  s.commitments=[{id:'break',title:'Break',start:'2026-11-02T14:20:00-05:00',end:'2026-11-02T14:40:00-05:00'}];
  const result=allocate(s,s.today,s.today);
  assert.equal(result.sessions.reduce((n,x)=>n+x.durationMinutes,0),30);
  assert.ok(result.sessions.every(x=>x.mode==='timed'));
  validateSchedule(s,result.sessions,new Set([s.today]));
  s.commitments=[];
  const full=allocate(s,s.today,s.today);
  const timed=full.sessions.find(x=>x.mode==='timed')!;
  assert.equal(timed.mode==='timed' && timed.start,'2026-11-02T19:00:00.000Z');
  const baseline=full.sessions.reduce((n,x)=>n+x.durationMinutes,0);
  s.assessments[0].estimatedStudyMinutes=15;
  assert.ok(allocate(s,s.today,s.today).sessions.reduce((n,x)=>n+x.durationMinutes,0)<baseline);

});

test('timed demo assessments appear in hourly layout, block study capacity, and prioritize pre-exam prep',()=>{
  const s=createLegacyDemo();
  const expected = [
    { id: 'midterm-calculus', date: '2026-10-23', startMin: 10*60, endMin: 12*60 },
    { id: 'midterm-cs', date: '2026-10-24', startMin: 13*60, endMin: 15*60 },
    { id: 'midterm-psych', date: '2026-10-25', startMin: 10*60, endMin: 11*60+30 },
    { id: 'midterm-physics', date: '2026-10-26', startMin: 14*60, endMin: 16*60 }
  ];
  for (const e of expected) {
    const a = s.assessments.find(x => x.id === e.id);
    assert.ok(a?.start && a?.end, `${e.id} must have sample start and end`);
    const blocks = timedBlocks(s, e.date);
    const blk = blocks.find(b => b.id === e.id && b.kind === 'Assessment');
    assert.ok(blk, `${e.id} must appear in timedBlocks on ${e.date}`);
    assert.equal(blk.start, e.startMin);
    assert.equal(blk.end, e.endMin);
  }
  // Untimed assessments must not have fabricated start/end times
  assert.ok(s.assessments.filter(a => !a.id.startsWith('midterm-')).every(a => !a.start && !a.end));

  // Engine treats timed assessment windows as fixed unavailable time and prioritizes prep before the exam
  s.sessions = [];
  s.availability = Array.from({ length: 7 }, (_, i) => ({ id: `av-${i}`, weekday: i + 1, startTime: '09:00', endTime: '20:00' }));
  const plan = allocate(s, '2026-10-23', '2026-10-26');
  validateSchedule(s, plan.sessions, new Set(['2026-10-23', '2026-10-24', '2026-10-25', '2026-10-26']));
  for (const e of expected) {
    const a = s.assessments.find(x => x.id === e.id)!;
    const aStart = Date.parse(a.start!), aEnd = Date.parse(a.end!);
    const timedOnDay = plan.sessions.filter(x => x.date === e.date && x.mode === 'timed');
    for (const sess of timedOnDay) {
      if (sess.mode !== 'timed') continue;
      const sStart = Date.parse(sess.start), sEnd = Date.parse(sess.end);
      assert.ok(sEnd <= aStart || sStart >= aEnd, `study session ${sess.id} must not overlap timed assessment ${e.id}`);
      if (sess.assessmentId === e.id) {
        assert.ok(sEnd <= aStart, `prep for ${e.id} on exam day must finish before exam starts`);
      }
    }
  }
});

test('openStore preserves customized demo-derived records and only rebuilds the original seed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-backfill-'));
  try {
    const dbPath = join(dir, 'db.json');
    // Simulate an existing persisted v2 database created before midterm times existed
    const legacySeed = createLegacyDemo();
    for (const a of legacySeed.assessments) { delete a.start; delete a.end; }
    legacySeed.assessments.push({ id: 'imported-uuid-1', courseId: 'calculus', title: 'Imported Essay', dueDate: '2026-11-10', weightPercent: 15, gradePercent: null });
    legacySeed.commitments.push({ id: 'custom-c', title: 'Custom commitment', start: '2026-10-22T18:00:00-04:00', end: '2026-10-22T20:00:00-04:00' });
    legacySeed.documents.push({id:'original-reference',courseId:'calculus',title:'Original',filename:'original.pdf',size:120,uploadedAt:'2026-10-01T14:00Z'});
    legacySeed.proposals.push({id:'prior',sourceRevision:7,reason:'Previous scheduler',severity:'major',status:'pending',changes:[],unscheduledMinutes:0});
    const v2 = { version: 2, activeId: 'fall-2026', revision: 7, terms: { 'fall-2026': { ...legacySeed, revision: 7 } } };
    const { writeFile } = await import('node:fs/promises');
    await writeFile(dbPath, JSON.stringify(v2, null, 2));

    const store = await openStore(dbPath);
    const ctx = store.read();
    assert.equal(ctx.revision, 8, 'additive academic schema migration invalidates old reviews once');
    assert.ok(ctx.commitments.some(c => c.id === 'custom-c'), 'existing commitments preserved');
    assert.deepEqual(ctx.assessments,legacySeed.assessments);
    assert.deepEqual(ctx.logs,legacySeed.logs);
    assert.deepEqual(ctx.sessions,legacySeed.sessions);
    assert.deepEqual(ctx.goals,legacySeed.goals);
    assert.deepEqual(ctx.documents,legacySeed.documents);
    await assert.rejects(createServices(store).applyScheduleChanges({proposalId:'prior',approved:true}),/State changed/);
    assert.deepEqual(store.read().proposals,legacySeed.proposals);
    assert.equal(ctx.legacyStudyPlan,true);
    const services=createServices(store);
    const next=await services.previewScheduleChanges({reason:'Review the new study model'});
    await services.applyScheduleChanges({proposalId:next.id,approved:true});
    assert.equal(store.read().legacyStudyPlan,undefined);
    assert.deepEqual(store.read().logs,legacySeed.logs);
    assert.deepEqual(store.read().documents,legacySeed.documents);
    assert.equal(ctx.profile.studyWorkload?.weeklyMinutes,720);
    const imported = ctx.assessments.find(a => a.id === 'imported-uuid-1');
    assert.ok(imported && !imported.start && !imported.end, 'imported syllabus assessment must not get fabricated times');
    const untouched=join(dir,'untouched.json');
    await writeFile(untouched,JSON.stringify(createLegacyDemo()));
    const rebuilt=await openStore(untouched);
    assert.deepEqual(rebuilt.read(), {...createSeed(),revision:1});
    assert.deepEqual((await openStore(untouched)).read(),rebuilt.read());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
