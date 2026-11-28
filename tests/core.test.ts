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
    assert.equal(Object.keys(services).length,14);
    assert.equal(Object.keys(schemas).length,14);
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
