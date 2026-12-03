import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {createSeed} from '../server/core/seed';
import {academicOccurrences} from '../shared/academicCalendar';
import {allocate,validateSchedule} from '../server/features/academic/engine';
import {handleVoiceCommand} from '../server/features/accountability/assistant';
import {schemas} from '../server/core/validation';
import {positionedPdf,imageOnlyPdf} from './pdf-fixture';
import type {ConfirmSyllabusInput,AcademicActivity} from '../shared/types';

const syllabus=()=>positionedPdf([
 {text:'MATH 1A03 Calculus'},{text:'Fall 2026'},{text:'Instructor: Dr. Ada Example'},
 {text:'Assessment',x:50,y:660},{text:'Due Date',x:265,y:660},{text:'Weight',x:450,y:660},
 {text:'Midterm 1',x:50,y:640},{text:'October 22, 2026',x:265,y:640},{text:'25%',x:450,y:640},
 {text:'Essay',x:50,y:620},{text:'November 12, 2026',x:265,y:620},{text:'30%',x:450,y:620},
 {text:'Final Exam',x:50,y:600},{text:'TBA',x:265,y:600},{text:'45%',x:450,y:600},
 {text:'Lectures: Mondays 14:00 to 15:00 in HH 101',y:560},
 {text:'Tutorial section 1: Tuesdays 10:00 AM to 11:00 AM',y:540},
 {text:'Tutorial section 3: Wednesdays 10:00 AM to 11:00 AM',y:520},
 {text:'Office hours: Thursdays 2:00 PM to 3:00 PM in HH 102',y:500},
 {text:'Reading week: October 12 to 16, 2026',y:480},
 {text:'ACADEMIC INTEGRITY',y:440},{text:'For example an assignment on October 1, 2026 incurs a penalty of 20%.',y:420}
]);
async function fixture(){const directory=await mkdtemp(join(tmpdir(),'motion-pass3-')),path=join(directory,'db.json'),store=await openStore(path),services=createServices(store);return {directory,path,store,services,cleanup:()=>rm(directory,{recursive:true,force:true})};}
const activity=(patch:Partial<AcademicActivity>={}):Omit<AcademicActivity,'id'>=>({courseId:'calculus',kind:'lecture',title:'Calculus lecture',optional:false,confirmed:true,schedule:{startDate:'2026-10-19',endDate:'2026-12-18',weekdays:[1],startTime:'16:00',endTime:'17:00'},...patch});

test('layout-backed import associates cells, preserves TBA, sections, exceptions and negative evidence without writing',async()=>{
 const f=await fixture();try{
  const before=f.store.read(),preview=await f.services.importSyllabus({filename:'outline.pdf',pdfBase64:syllabus()});
  assert.deepEqual(f.store.read(),before);assert.equal(preview.draft?.courseCode,'MATH 1A03');
  const midterm=preview.draft!.assessments.find(a=>a.title==='Midterm 1')!;assert.equal(midterm.dueDate,'2026-10-22');assert.equal(midterm.weightPercent,25);assert.equal(midterm.evidence?.[0].method,'table');assert.ok(midterm.evidence?.[0].box);
  assert.equal(preview.draft!.assessments.find(a=>a.title==='Final Exam')?.dueDate,null);
  assert.equal(preview.draft!.assessments.length,3);assert.ok(!preview.draft!.assessments.some(a=>a.dueDate==='2026-10-01'));
  assert.equal(preview.draft!.activities?.filter(a=>a.kind==='tutorial').length,2);assert.ok(preview.draft!.activities?.filter(a=>a.kind==='tutorial').every(a=>!a.confirmed&&!a.include));
  assert.deepEqual(preview.draft!.exceptions?.map(e=>[e.startDate,e.endDate]),[['2026-10-12','2026-10-16']]);
 }finally{await f.cleanup();}
});
test('atomic reviewed import, missing facts, restart, duplicate retries, revised dates and stale/invalid review preservation',async()=>{
 const f=await fixture();try{
  const bytes=syllabus(),preview=await f.services.importSyllabus({filename:'outline.pdf',pdfBase64:bytes});
  const input:ConfirmSyllabusInput={importKey:preview.importKey!,sourceRevision:f.store.read().revision,semesterId:f.store.read().semester.id,filename:'outline.pdf',pdfBase64:bytes,draft:preview.draft!};
  const result=await f.services.confirmSyllabus(input),saved=f.store.read();
  assert.equal(saved.assessments.filter(a=>a.courseId===result.courseId).length,2);assert.ok(saved.academicActivities?.some(a=>a.kind==='assessment'&&a.title==='Final Exam'&&a.dueDate===null));
  const again=await f.services.confirmSyllabus(input);assert.equal(again.reused,true);assert.deepEqual(f.store.read(),saved);
  assert.deepEqual(JSON.parse(JSON.stringify((await openStore(f.path)).read())),JSON.parse(JSON.stringify(saved)));
  const changed=syllabus().replace(/never-matches/,''); // use a distinct supplementary source below
  const supplement=positionedPdf([{text:'MATH 1A03 Calculus'},{text:'Fall 2026'},{text:'Midterm 1 due October 29, 2026 worth 25%'}]);
  const revised=await f.services.importSyllabus({filename:'update.pdf',pdfBase64:supplement});
  const update:ConfirmSyllabusInput={...input,importKey:revised.importKey!,pdfBase64:supplement,filename:'update.pdf',sourceRevision:saved.revision,courseId:result.courseId,draft:{...revised.draft!,activities:[],exceptions:[]}};
  await assert.rejects(f.services.confirmSyllabus(update),/Explicitly approve/);assert.deepEqual(f.store.read(),saved);
  update.draft.assessments[0].replace=true;await f.services.confirmSyllabus(update);
  assert.equal(f.store.read().assessments.filter(a=>a.courseId===result.courseId&&a.title==='Midterm 1').length,1);assert.equal(f.store.read().assessments.find(a=>a.courseId===result.courseId&&a.title==='Midterm 1')?.dueDate,'2026-10-29');
  assert.deepEqual(f.store.read().logs,saved.logs);assert.deepEqual(f.store.read().sessions.filter(s=>s.status!=='planned'||s.date<saved.today),saved.sessions.filter(s=>s.status!=='planned'||s.date<saved.today));
  await assert.rejects(f.services.confirmSyllabus({...update,importKey:preview.importKey!,pdfBase64:changed,semesterId:'wrong'}),/semester|review/i);
 }finally{await f.cleanup();}
});
test('classes share planner capacity, recurrence scopes preserve history, exceptions and DST keep stable identities',async()=>{
 const f=await fixture();try{
  const original=f.store.read();const lecture=await f.services.saveAcademicActivity({activity:activity()});
  const state=f.store.read(),occurrences=academicOccurrences(state,'2026-10-19','2026-11-09').filter(a=>a.activityId===lecture.id);
  assert.equal(occurrences[0].start,'2026-10-19T20:00:00.000Z');assert.equal(occurrences.at(-1)?.start,'2026-11-09T21:00:00.000Z');
  const plan=allocate(state,state.today,state.semester.end);validateSchedule(state,plan.sessions,new Set(plan.sessions.filter(s=>s.date>=state.today).map(s=>s.date)));
  assert.ok(plan.sessions.filter(s=>s.mode==='timed').every(s=>s.mode!=='timed'||!occurrences.some(o=>Date.parse(s.start)<Date.parse(o.end)&&Date.parse(s.end)>Date.parse(o.start))));
  await f.services.editAcademicActivity({id:lecture.id,date:'2026-10-26',scope:'one',patch:{cancelled:true}});
  assert.ok(!academicOccurrences(f.store.read(),'2026-10-26','2026-10-26').some(a=>a.activityId===lecture.id));
  await f.services.editAcademicActivity({id:lecture.id,date:'2026-11-02',scope:'future',patch:{schedule:{...lecture.schedule!,startTime:'17:00',endTime:'18:00'}}});
  const future=academicOccurrences(f.store.read(),'2026-11-02','2026-11-02').find(a=>a.activityId===lecture.id)!;assert.equal(future.id,`${lecture.id}@2026-11-02`);assert.equal(future.start,'2026-11-02T22:00:00.000Z');
  assert.deepEqual(f.store.read().logs,original.logs);await assert.rejects(f.services.editAcademicActivity({id:lecture.id,date:'2026-10-01',scope:'future',patch:{cancelled:true}}),/current and future/);
  await f.store.mutate(s=>{(s.academicExceptions||=[]).push({id:'break',courseId:'calculus',title:'Reading week',startDate:'2026-11-09',endDate:'2026-11-13'});});
  assert.equal(academicOccurrences(f.store.read(),'2026-11-09','2026-11-09').filter(a=>a.activityId===lecture.id).length,0);
  assert.equal(academicOccurrences(f.store.read(),'2027-01-01','2027-02-01').length,0);
 }finally{await f.cleanup();}
});
test('optional opportunities consume no capacity until an available visit is accepted; invalid attendance and stale offers never write',async()=>{
 const f=await fixture();try{
  const baseline=allocate(f.store.read(),'2026-10-19','2026-10-25');
  const hours=await f.services.saveAcademicActivity({activity:activity({kind:'officeHours',title:'Calculus office hours',optional:true,confirmed:false,schedule:{startDate:'2026-10-19',endDate:'2026-12-18',weekdays:[4],startTime:'14:00',endTime:'15:00'}})});
  assert.deepEqual(allocate(f.store.read(),'2026-10-19','2026-10-25').sessions,baseline.sessions);
  const sessionId=crypto.randomUUID(),offer=await handleVoiceCommand(f.services,{text:'When can I meet my calculus professor?',sessionId});assert.match(offer.reply,/Would you like to attend/);
  const accepted=await handleVoiceCommand(f.services,{text:"Yeah, I'll go.",sessionId});assert.equal(accepted.mutated,true,accepted.reply);assert.ok(f.store.read().commitments.some(c=>c.id===`attendance:${hours.id}@2026-10-22`));assert.ok(accepted.schedule?.proposalId);
  const before=f.store.read();await assert.rejects(f.services.attendAcademicOpportunity({activityId:hours.id,date:'2026-10-23'}),/occurrence/);assert.deepEqual(f.store.read(),before);
  await handleVoiceCommand(f.services,{text:'When can I get help with calculus?',sessionId});await f.services.updateStudentProfile({patch:{name:'Changed'}});const snapshot=f.store.read();const stale=await handleVoiceCommand(f.services,{text:"I'll go",sessionId});assert.equal(stale.mutated,false);assert.deepEqual(f.store.read(),snapshot);
 }finally{await f.cleanup();}
});
test('conversational source review corrections and section selection stay read-only; academic queries and recurrence edits use shared services',async()=>{
 const f=await fixture();try{
  const sessionId=crypto.randomUUID(),before=f.store.read(),talk=(text:string)=>handleVoiceCommand(f.services,{text,sessionId});
  await handleVoiceCommand(f.services,{text:'Review this syllabus',sessionId,attachment:{filename:'outline.pdf',base64:syllabus()}});
  const correction=await talk('The first midterm is actually October 23, 2026.');assert.match(correction.reply,/2026-10-23/);assert.deepEqual(f.store.read(),before);
  const section=await talk("I'm in tutorial section three.");assert.match(section.reply,/Selected/);assert.deepEqual(f.store.read(),before);
  await talk("Don't add the optional readings.");assert.deepEqual(f.store.read(),before);
  const next=await talk("When's my next midterm?");assert.match(next.reply,/Midterm|midterm/);
  const lecture=await f.services.saveAcademicActivity({activity:activity()});
  const cancel=await talk('My calculus lecture is cancelled tomorrow.');assert.equal(cancel.mutated,false,'no lecture tomorrow; must not cancel a different day');
  const review=await talk('My calculus lecture is cancelled on October 26, 2026.');assert.ok(review.pendingAction,review.reply);assert.equal(review.mutated,false);
  const change=await talk('yes');assert.equal(change.mutated,true,change.reply);assert.ok(!academicOccurrences(f.store.read(),'2026-10-26','2026-10-26').some(a=>a.activityId===lecture.id));
 }finally{await f.cleanup();}
});
test('additive migration preserves every old term, ID, grade, log and document; invalid nested academic input rolls back',async()=>{
 const f=await fixture();try{
  const seed=createSeed();seed.profile.id='preservation-fixture';const second=structuredClone(seed);second.semester={id:'other',label:'Other',start:seed.semester.start,end:seed.semester.end};
  const path=join(f.directory,'legacy.json');await writeFile(path,JSON.stringify({version:2,activeId:seed.semester.id,revision:7,terms:{[seed.semester.id]:seed,other:second}}));
  const migrated=await openStore(path);assert.equal(migrated.read().academicVersion,1);for(const field of ['courses','assessments','sessions','logs','documents'] as const)assert.deepEqual(migrated.read()[field],seed[field]);
  await migrated.select('other');for(const field of ['courses','assessments','sessions','logs','documents'] as const)assert.deepEqual(migrated.read()[field],second[field]);
  const a=activity({schedule:{startDate:'2026-10-19',endDate:'2026-12-18',weekdays:[8],startTime:'14:00',endTime:'15:00'}});assert.equal(schemas.saveAcademicActivity.safeParse({activity:a}).success,false);const before=f.store.read();await assert.rejects(f.services.saveAcademicActivity({activity:a}));assert.deepEqual(f.store.read(),before);
 }finally{await f.cleanup();}
});
test('unseen source variants retain conflicts, absent years, aggregate weights and reject scans without inventing facts',async()=>{
 const f=await fixture();try{
  const noYear=await f.services.importSyllabus({filename:'unknown.pdf',pdfBase64:positionedPdf([{text:'MATH 2X03 Linear Algebra'},{text:'Term test due October 22 worth 20 percent.'}])});
  assert.equal(noYear.draft!.assessments.length,1);assert.ok(noYear.draft!.assessments.every(a=>a.dueDate===null));assert.equal(noYear.draft!.assessments[0].weightPercent,20);
  const contradictory=await f.services.importSyllabus({filename:'changes.pdf',pdfBase64:positionedPdf([{text:'MATH 2X03 Linear Algebra'},{text:'Fall 2026'},{text:'Term Test 1 due October 22, 2026 worth 25%'},{text:'Term Test 1 due October 29, 2026 worth 35%'},{text:'Quizzes 70%'},{text:'Participation 40%'}])});
  const test=contradictory.draft!.assessments.find(a=>a.title==='Term Test 1')!;assert.equal(test.dueDate,null);assert.equal(test.weightPercent,null);assert.equal(test.quality?.status,'conflicting');
  assert.equal(contradictory.draft!.assessments.find(a=>a.title==='Quizzes')?.weightPercent,70);assert.equal(contradictory.draft!.assessments.find(a=>a.title==='Quizzes')?.aggregate,true);assert.ok(contradictory.warnings.some(w=>/110/.test(w)));
  await assert.rejects(f.services.importSyllabus({filename:'scan.pdf',pdfBase64:imageOnlyPdf()}),/OCR/);
  const bounded=await f.services.importSyllabus({filename:'teaching.pdf',pdfBase64:positionedPdf([{text:'MATH 2X03 Linear Algebra'},{text:'Fall 2026'},{text:'Teaching period: September 8 to December 4, 2026'},{text:'Lectures: Mondays 14:00 to 15:00'}])});
  const lecture=bounded.draft!.activities!.find(a=>a.kind==='lecture')!;assert.equal(lecture.schedule?.startDate,'2026-09-08');assert.equal(lecture.schedule?.endDate,'2026-12-04');
  const mixed=await f.services.importSyllabus({filename:'mixed.pdf',pdfBase64:positionedPdf([{text:'MATH 2X03 Linear Algebra'},{text:'Fall 2026'},{text:'Lectures: Mondays 9:00 AM to 10:00 AM; Tuesdays 2:00 PM to 3:00 PM'}])});
  assert.ok(mixed.draft!.activities!.some(a=>a.kind==='lecture'&&!a.schedule&&a.quality?.reasons.some(r=>/different time ranges/.test(r))));
 }finally{await f.cleanup();}
});
