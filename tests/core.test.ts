import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { schemas } from '../server/core/validation';

test('check-in persists, approval protects history, and stale proposals cannot apply', async () => {
  const directory=await mkdtemp(join(tmpdir(),'motion-test-'));
  try {
    const path=join(directory,'db.json');
    const store=await openStore(path); const services=createServices(store);
    const before=store.read();
    const result=await services.submitCheckIn({date:before.today,confidence:{calculus:1},note:'Missed study',reports:[{sessionId:'today-calculus',actualMinutes:0,status:'missed'}]});
    assert.equal(store.read().courses[0].confidence,1);
    assert.equal(result.proposal.severity,'major');
    assert.deepEqual(store.read().sessions.find(s=>s.id==='future-calculus'),before.sessions.find(s=>s.id==='future-calculus'));
    await assert.rejects(services.applyScheduleChanges({proposalId:result.proposal.id,approved:false}),/Approve/);
    await services.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
    assert.equal(store.read().sessions.find(s=>s.id==='future-calculus')?.date,'2026-10-21');
    await services.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
    assert.deepEqual(store.read().sessions.filter(s=>s.status==='completed'),before.sessions.filter(s=>s.status==='completed'));
    assert.deepEqual(store.read().logs.slice(0,4),before.logs);
    const stale=await services.previewScheduleChanges({reason:'test stale'});
    await services.updateStudentProfile({patch:{name:'Alex Updated'}});
    await assert.rejects(services.applyScheduleChanges({proposalId:stale.id,approved:true}),/State changed/);
    const reopened=await openStore(path);
    assert.equal(reopened.read().profile.name,'Alex Updated');
    assert.equal(reopened.read().checkIns.length,1);
    const snapshot=store.read();
    await assert.rejects(services.submitCheckIn({date:before.today,confidence:{unknown:1},note:'invalid',reports:[{sessionId:'today-cs',actualMinutes:30,status:'completed'}]}));
    assert.deepEqual(store.read(),snapshot,'failed compound check-in rolls back');
  } finally { await rm(directory,{recursive:true,force:true}); }
});
test('all fourteen contracts are wired and callable; inputs reject invalid values', async () => {
  const directory=await mkdtemp(join(tmpdir(),'motion-contract-'));
  try {
    const services=createServices(await openStore(join(directory,'db.json')));
    assert.equal(Object.keys(services).length,23);
    assert.equal(Object.keys(schemas).length,23);
    const context=await services.getStudentContext({});
    assert.equal(context.courses.length,4);
    assert.equal((await services.getSchedule({start:context.today,end:context.today})).sessions.length,4);
    assert.equal((await services.getAcademicProgress({})).completedMinutes,180);
    assert.equal((await services.getDailyBriefing({date:context.today})).plannedMinutes,180);
    assert.equal((await services.importSyllabus({filename:'sample.pdf',pdfBase64:'JVBERi0='})).source,'mock');
    await services.updateStudentProfile({patch:{preferredSessionMinutes:30}});
    await services.updateAvailability({availability:context.availability});
    assert.equal((await services.recordGrade({assessmentId:'quiz-calculus',gradePercent:88})).gradePercent,88);
    await services.updateAcademicGoal({goalId:'goal-calculus',targetGrade:90,weeklyMinutes:300});
    assert.equal((await services.logStudySession({sessionId:'today-cs',actualMinutes:40,status:'completed'})).actualMinutes,40);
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
 const {timedBlocks}=await import('../src/features/academic-ui/calendarLayout');const {createSeed}=await import('../server/core/seed');const s=createSeed();
 const blocks=timedBlocks(s,'2026-10-19');assert.equal(blocks.length,4);assert.equal(blocks[0].start,14*60);assert.equal(blocks[0].end,14*60+45);
 assert.equal(timedBlocks(s,'2026-10-20').some(b=>b.kind==='Study'),false);
 s.commitments.push({id:'overlap',title:'Meeting',start:'2026-10-19T18:15:00Z',end:'2026-10-19T19:00:00Z'});
 const overlap=timedBlocks(s,'2026-10-19');assert.equal(overlap.find(b=>b.id==='today-calculus')?.lanes,2);assert.equal(overlap.find(b=>b.id==='overlap')?.lane,1);
 s.commitments.push({id:'overnight',title:'Travel',start:'2026-10-19T23:00:00-04:00',end:'2026-10-20T01:00:00-04:00'});
 assert.equal(timedBlocks(s,'2026-10-19').find(b=>b.id==='overnight')?.end,1440);assert.equal(timedBlocks(s,'2026-10-20').find(b=>b.id==='overnight')?.start,0);
});

test('commitments validate timestamps, persist in the active semester and preserve schedules',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'motion-commitment-'));
 try{
  const path=join(directory,'db.json');const store=await openStore(path);const services=createServices(store);const before=store.read();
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
