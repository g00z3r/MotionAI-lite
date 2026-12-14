import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { allocate } from '../server/features/academic/engine';
import { academicDeadlines, calendarDay } from '../shared/academicCalendar';
import { defaultStudyWorkload, importantShortfalls, provisionalStudy, sameStudyPreferences } from '../shared/studyWorkload';
import { instant } from '../shared/calendarTime';
import { reviewedSemesterBounds } from '../shared/syllabusReview';
import type { StudentContext, StudySession } from '../shared/types';
import { calendarEntries } from '../src/features/academic-ui/calendarLayout';
import { createSyllabusPageCache } from '../src/features/academic-ui/SyllabusSourcePage';
import type { PDFPageProxy } from 'pdfjs-dist';
import { createLegacyDemo } from './legacy-demo';
import { winterOutline } from './pass6-syllabus-fixture';

async function workspace(run:(context:{store:Awaited<ReturnType<typeof openStore>>;api:ReturnType<typeof createServices>;path:string})=>Promise<void>) {
 const dir = await mkdtemp(join(tmpdir(),'motion-pass6-'));
 const path = join(dir,'db.json');
 try {
  const store = await openStore(path);
  await run({store,api:createServices(store),path});
 } finally { await rm(dir,{recursive:true,force:true}); }
}

test('settings compare effective saved values, including toggling a protected day on and off',()=>{
 const s=createLegacyDemo(), profile=structuredClone(s.profile);
 const windows=[{id:'saved',weekday:1,startTime:'09:00',endTime:'17:00'}];
 profile.studyWorkload={...defaultStudyWorkload,restDays:[1]};
 assert.equal(sameStudyPreferences(profile,windows,s.profile,windows),false);
 profile.studyWorkload.restDays=[];
 assert.equal(sameStudyPreferences(profile,[{...windows[0],id:'draft'}],s.profile,windows),true);
 assert.equal(sameStudyPreferences(profile,[{...windows[0],endTime:'16:00'}],s.profile,windows),false);
 profile.workSchedule={knownThrough:'2026-10-22'};
 assert.equal(sameStudyPreferences(profile,windows,s.profile,windows),false);
 assert.equal(provisionalStudy(profile,'2026-10-22'),false);
 assert.equal(provisionalStudy(profile,'2026-10-23'),true);
});

test('PDF navigation reuses a pending or rendered page and evicts old canvases',async()=>{
 const rendered:number[]=[];
 const document={async getPage(page:number){
  const size=page===2?[792,612]:[612,792];
  return {
   getViewport:({scale}:{scale:number})=>({width:size[0]*scale,height:size[1]*scale}),
   render:()=>{rendered.push(page);return {promise:Promise.resolve(),cancel:()=>{}};}
  } as unknown as PDFPageProxy;
 }};
 const cache=createSyllabusPageCache(document,()=>({width:0,height:0}) as HTMLCanvasElement);
 const first=cache.read(1);
 assert.equal(first,cache.read(1));
 const [portrait,landscape]=await Promise.all([first,cache.read(2)]);
 assert.ok(portrait.canvas.height>portrait.canvas.width);
 assert.ok(landscape.canvas.width>landscape.canvas.height);
 assert.equal(await cache.read(1),portrait);
 for(const page of [3,4,5,6])await cache.read(page);
 await cache.read(1);
 assert.deepEqual(rendered,[1,2,3,4,5,6,1]);
 cache.close();
});

test('a mixed-size PDF reconciles contacts and cross-page tentative test dates and imports a confirmed timetable atomically',()=>workspace(async ({api,store,path})=>{
 const term=await api.createSemester({label:'Winter 2027',start:'2027-01-06',end:'2027-04-30'});
 await api.selectSemester({id:term.id});
 const filename='Applied Statistics.pdf',pdfBase64=winterOutline();
 const preview=await api.importSyllabus({filename,pdfBase64});
 const draft=preview.draft!;
 assert.equal(preview.extraction?.pages,3);
 assert.deepEqual(draft.details?.people?.map(p=>[p.name,p.email,p.role]),[
  ['Dr. Ada Chen','achen@example.edu','instructor'],['Jordan Chen','jordan.chen@example.edu','instructor']]);
 assert.ok(!draft.assessments.some(row=>/allowed|test dates/i.test(row.title)));
 const group=draft.assessments.find(row=>row.aggregate&&/midterm/i.test(row.title));
 assert.equal(group?.weightPercent,40);
 assert.deepEqual(draft.assessments.filter(row=>!!group&&row.parentTitle===group.title).map(row=>[row.title,row.dueDate,row.deadlineStatus,row.weightPercent]),[
  ['Midterm 1','2027-02-05','tentative',null],['Midterm 2','2027-03-05','tentative',null]]);
 const classes=draft.activities!.filter(item=>item.schedule&&['lecture','tutorial'].includes(item.kind));
 assert.equal(classes.length,2);
 classes.forEach(item=>{item.confirmed=true;});
 const input={filename,pdfBase64,importKey:preview.importKey!,sourceRevision:preview.sourceRevision!,semesterId:term.id,draft};
 const state=store.read();
 await assert.rejects(api.confirmSyllabus(input),/2027-01-04.*2027-01-06/);
 assert.deepEqual(store.read(),state);
 const bounds=reviewedSemesterBounds(draft,term);
 assert.deepEqual(bounds,{start:'2027-01-04',end:'2027-04-30'});
 const result=await api.confirmSyllabus({...input,extendSemester:bounds});
 const saved=store.read();
 const week={start:'2027-01-04',end:'2027-01-10'};
 const timetable=await api.getSchedule(week);
 assert.deepEqual(timetable.activities?.filter(a=>a.confirmed).map(a=>[a.kind,a.date]),[
  ['lecture','2027-01-05'],['lecture','2027-01-06'],['tutorial','2027-01-06'],['lecture','2027-01-08']]);
 assert.equal(calendarEntries(saved,'2027-01-06',new Set(['class'])).length,2);
 assert.equal(calendarEntries(saved,'2027-02-05',new Set(['deadline']))[0].label,'Tentative deadline');
 assert.equal(saved.semester.start,'2027-01-04');
 assert.equal(saved.today,'2027-01-06');
 const firstMidterm=academicDeadlines(saved).find(a=>a.title==='Midterm 1')!;
 assert.equal(firstMidterm.weightPercent,null);
 assert.ok(allocate({...saved,availability:[{id:'study-window',weekday:3,startTime:'15:30',endTime:'18:30'}]},'2027-02-01','2027-02-05')
   .sessions.some(session=>session.assessmentId===firstMidterm.id));
 const reopened=await openStore(path), sameApi=createServices(reopened);
 assert.deepEqual(await sameApi.getSchedule(week),timetable);
 assert.equal((await sameApi.confirmSyllabus({...input,extendSemester:bounds})).reused,true);
 const lecture=saved.academicActivities!.find(a=>a.courseId===result.courseId&&a.kind==='lecture')!;
 await sameApi.editAcademicActivity({id:lecture.id,scope:'all',date:saved.today,patch:{schedule:lecture.schedule,confirmed:true}});
 assert.deepEqual(await sameApi.getSchedule(week),timetable);
}));

test('a conditional grading policy remains attached to the source and suppresses course projections',()=>workspace(async ({api,store})=>{
 const filename='Engineering grading.txt';
 const pdfBase64=Buffer.from(['ENGR 230 - Materials','Fall 2026','Assessment','Midterm: October 26, 30%',
  'Final exam: December 5, 70%','The weight of a missed midterm will be transferred to the final exam.',
  'The final grade uses whichever is higher.','Option B: Midterm 10%, final exam 90%.'].join('\n')).toString('base64');
 const preview=await api.importSyllabus({filename,pdfBase64});
 const draft=preview.draft!;
 assert.equal(draft.details?.gradingMode,'informational');
 assert.equal(draft.assessments.length,2);
 assert.ok(draft.knowledge?.some(f=>f.kind==='grading'&&f.text.includes('transferred')));
 const imported=await api.confirmSyllabus({filename,pdfBase64,importKey:preview.importKey!,sourceRevision:preview.sourceRevision!,semesterId:preview.semesterId!,draft});
 const s=store.read();
 assert.equal(s.assessments.filter(a=>a.courseId===imported.courseId).length,0);
 assert.deepEqual(academicDeadlines(s).filter(a=>a.courseId===imported.courseId).map(a=>a.weightPercent),[null,null]);
 assert.ok(s.documents.find(d=>d.id===imported.documentId)?.knowledge?.some(f=>f.text.includes('Option B')));
}));

const stamp=(s:StudentContext,date:string,time:number)=>new Date(instant(date,time,s.profile.timezone)).toISOString();

test('free seminar moves and shift edits keep the plan, conflicts move only displaced study, and early completion frees time',()=>workspace(async ({api,store})=>{
 const s=store.read(), date=s.today, course=s.courses[0];
 const session=(id:string,day:string,from:number,assessmentId?:string):StudySession=>({id,date:day,courseId:course.id,title:'Study',assessmentId,
  mode:'timed',status:'planned',durationMinutes:45,start:stamp(s,day,from),end:stamp(s,day,from+45)});
 const next=calendarDay(date,1), third=calendarDay(date,2), fourth=calendarDay(date,3);
 const study=[session('today',date,600,'work'),session('prep',next,660,'work'),session('unrelated',third,780),session('other-day',fourth,840)];
 await store.mutate(draft=>{
  draft.sessions=study;draft.logs=[];draft.commitments=[];
  draft.assessments=[{id:'work',courseId:course.id,title:'Essay',dueDate:calendarDay(date,6),weightPercent:40,gradePercent:null,estimatedStudyMinutes:90}];
  draft.availability=Array.from({length:7},(_,i)=>({id:String(i),weekday:i+1,startTime:'08:00',endTime:'19:00'}));
  draft.academicActivities=[{id:'seminar',courseId:course.id,title:'Research seminar',kind:'seminar',confirmed:true,optional:false,
   schedule:{startDate:date,endDate:draft.semester.end,weekdays:[1],startTime:'12:00',endTime:'13:00'}}];
 });
 await api.editAcademicActivity({id:'seminar',date,scope:'one',patch:{schedule:{startDate:date,endDate:date,weekdays:[1],startTime:'13:30',endTime:'14:30'}}});
 assert.equal(store.read().proposals.at(-1)?.changes.length,0);
 assert.deepEqual(store.read().sessions,study);
 const shift=await api.previewCommitmentChange({kind:'add',applyIfUnchanged:true,title:'Shift',category:'work',start:stamp(s,next,960),end:stamp(s,next,1080)});
 assert.equal(shift.status,'applied');
 const savedShift=store.read().commitments[0];
 const conflict=await api.previewCommitmentChange({kind:'edit',id:savedShift.id,applyIfUnchanged:true,title:'Shift',category:'work',start:stamp(s,next,620),end:stamp(s,next,735)});
 assert.equal(conflict.status,'pending');
 assert.deepEqual(conflict.changes.map(c=>c.sessionId),['prep']);
 await assert.rejects(api.applyScheduleChanges({proposalId:conflict.id,approved:false}),/Approve/);
 await api.applyScheduleChanges({proposalId:conflict.id,approved:true});
 const report=await api.submitCheckIn({date,note:'Finished early',confidence:{},reports:[{sessionId:'today',status:'completed',actualMinutes:15,outcome:'finished'}]});
 assert.deepEqual(report.proposal.changes.map(c=>[c.sessionId,c.after]),[['prep',null]]);
 await api.applyScheduleChanges({proposalId:report.proposal.id,approved:true});
 assert.deepEqual(store.read().sessions.filter(row=>row.status==='planned'),study.slice(2));
 assert.match((await api.getDailyBriefing({date})).text,/freed 1 study session/i);
}));

test('proportionate warnings omit tiny or distant gaps and optional review never raises a shortfall',()=>{
 const s=createLegacyDemo();
 s.sessions=[];s.logs=[];s.availability=[];s.academicActivities=[];
 const [a,b]=s.assessments;
 a.dueDate=calendarDay(s.today,3);a.gradePercent=null;b.dueDate=calendarDay(s.today,30);b.gradePercent=null;
 assert.deepEqual(importantShortfalls(s,[{assessmentId:a.id,minutes:5},{assessmentId:b.id,minutes:90}],s.today),[]);
 assert.equal(importantShortfalls(s,[{assessmentId:a.id,minutes:60}],s.today)[0]?.assessment.id,a.id);
 s.assessments=[];
 assert.equal(allocate(s,s.today,s.profile.semesterEnd).unscheduledMinutes,0);
});

test('weekend study is a preference inside explicit protected days',()=>{
 const s=createLegacyDemo();
 s.sessions=[];s.logs=[];s.assessments=[];s.commitments=[];s.academicActivities=[];
 s.courses=s.courses.slice(0,1);s.goals=s.goals.slice(0,1);s.goals[0].weeklyMinutes=20;
 s.availability=[1,6,7].map(weekday=>({id:String(weekday),weekday,startTime:'09:00',endTime:'17:00'}));
 const sunday=calendarDay(s.today,6);
 const baseline=allocate(s,s.today,sunday);
 assert.ok(baseline.sessions.every(session=>session.date===s.today));
 s.profile.studyWorkload={...defaultStudyWorkload,preferWeekends:true,restDays:[6]};
 const preferred=allocate(s,s.today,sunday);
 assert.ok(preferred.sessions.some(session=>session.date===sunday));
 assert.ok(preferred.sessions.every(session=>session.date!==calendarDay(s.today,5)));
});
