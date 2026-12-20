import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLegacyDemo } from './legacy-demo';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { workloadModel } from '../server/features/academic/workloadEstimate';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { schemas } from '../server/core/validation';
import { calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import { defaultStudyPlanning, defaultStudyWorkload, workloadCategory } from '../shared/studyWorkload';
import type { AcademicActivity, Assessment, Course, StudentContext, WorkloadInputs } from '../shared/types';

const first='2026-10-19';
const date=(n:number)=>calendarDay(first,n);
function workspace() {
  const s=createLegacyDemo();
  Object.assign(s,{today:first,assessments:[],commitments:[],sessions:[],logs:[],proposals:[],academicActivities:[],academicExceptions:[]});
  s.profile.studyPlanning={...defaultStudyPlanning};
  s.profile.classGapStudy={enabled:false};
  s.profile.studyWorkload={...defaultStudyWorkload,restDays:[6,7],dailyMinutes:120};
  s.profile.semesterStart=s.semester.start=first;
  s.profile.semesterEnd=s.semester.end=date(83);
  s.profile.preferredSessionMinutes=60;
  s.goals.forEach(g=>g.weeklyMinutes=0);
  s.availability=Array.from({length:7},(_,i)=>({id:String(i),weekday:i+1,startTime:'09:00',endTime:'10:00'}));
  return s;
}
function item(id:string,minutes:number|undefined,due=4,open=0,courseId='calculus'):Assessment {
  return {id,title:id,courseId,dueDate:date(due),weightPercent:10,gradePercent:null,estimatedStudyMinutes:minutes,workload:{releaseDate:date(open)}};
}
function shortage(s:ReturnType<typeof workspace>) {return forecastWorkload(s).items.reduce((n,i)=>n+i.missing,0);}

test('semester outlook distinguishes a quiet start, future bottlenecks, deadline changes and unknown dates',()=>{
  const s=workspace();
  s.academicActivities=[{id:'tba',title:'Oral exam',kind:'assessment',courseId:'calculus',confirmed:false,optional:false}];
  assert.equal(forecastWorkload(s).undated,1);
  assert.equal(forecastWorkload(s).items.length,0);
  s.assessments=[item('Essay',180,28,27)];
  assert.equal(shortage(s),120); // Sunday protected, Monday has one hour.
  s.assessments[0].dueDate=date(30);
  assert.equal(shortage(s),0);
  assert.deepEqual(allocate(s,first,date(6)).sessions,[]);
  for (const week of [5,6,7]) s.assessments.push(item('Week '+week,150,week*7+1,week*7));
  assert.deepEqual(forecastWorkload(s).items.map(i=>i.missing),[0,30,30,30]);
  s.profile.workSchedule={knownThrough:date(10)};
  assert.equal(forecastWorkload(s).items[0].provisional,true);
  s.commitments.push({id:'shift',title:'New shift',category:'work',start:date(28)+'T09:00:00-05:00',end:date(28)+'T10:00:00-05:00'});
  assert.equal(forecastWorkload(s).items[0].missing,60);
});

test('intraday deadlines, fragmented time, protected evenings, reservations and past weekly usage share capacity',()=>{
  const s=workspace();
  const a=item('exam',60,0);
  a.start=first+'T09:30:00-04:00';a.end=first+'T09:45:00-04:00';
  s.assessments=[a,item('reading',30,0)];
  assert.equal(shortage(s),45); // 30 before the exam, 15 after.
  s.sessions.push({id:'held',courseId:'calculus',assessmentId:'reading',title:'Read',date:first,status:'planned',mode:'timed',
    start:first+'T09:45:00-04:00',end:first+'T10:00:00-04:00',durationMinutes:15,reserved:true});
  assert.equal(shortage(s),45);assert.equal(forecastWorkload(s).items[1].reserved,15);
  s.assessments=[item('essay',60,0)];
  s.availability=[{id:'1',weekday:1,startTime:'16:40',endTime:'16:50'},{id:'2',weekday:1,startTime:'16:55',endTime:'17:30'}];
  s.profile.studyWorkload!.protectedEvenings=[1];
  assert.equal(shortage(s),60); // neither window has a usable 15 min period.
  s.today=date(2);s.assessments=[item('essay',60,2,2)];
  s.profile.studyWorkload!.weeklyMinutes=60;
  s.availability=[{id:'w',weekday:3,startTime:'12:00',endTime:'14:00'}];
  s.sessions=[{id:'past',title:'Read',courseId:'calculus',date:first,mode:'flexible',status:'completed',durationMinutes:60}];
  s.logs=[{id:'l',sessionId:'past',status:'completed',date:first,actualMinutes:45}];
  assert.equal(shortage(s),45);
});

test('independent enumeration of indivisible quarter hours checks release dates, course days, competing tasks and weekly caps',()=>{
  let random=957;
  const roll=(limit:number)=>{random=(1664525*random+1013904223)>>>0;return Math.floor(random/4294967296*limit);};
  let feasible=0,infeasible=0;
  for (let scenario=0;scenario<400;scenario++) {
    const s=workspace();
    const roomy=scenario>=200;
    const lengths=roomy?[2,2,2]:[roll(3),roll(3),roll(3)];
    const budget=roomy?4+roll(3):1+roll(6);
    const weekly=15*budget;
    s.profile.studyWorkload!.weeklyMinutes=weekly;
    s.availability=lengths.flatMap((n,d)=>n?[{id:String(d),weekday:d+1,startTime:'09:00',endTime:n===1?'09:15':'09:30'}]:[]);
    const jobs=Array.from({length:3},(_,i)=>{
      const opens=roomy?roll(2):roll(3),deadline=roomy?2:opens+roll(3-opens);
      const course=s.courses[i].id;
      const allowed=[0,1,2].filter(()=>roomy||roll(5)!==0);
      s.goals.find(g=>g.courseId===course)!.studyWeekdays=allowed.map(d=>d+1);
      const need=1+roll(2);
      s.assessments.push(item('job'+i,need*15,deadline,opens,course));
      return {need,allowed:allowed.filter(d=>d>=opens&&d<=deadline)};
    });
    const slots=lengths.flatMap((n,d)=>Array<number>(n).fill(d));
    const left=jobs.map(j=>j.need);
    function brute(index:number,used:number):number {
      if (index===slots.length || used===budget) return used;
      let best=brute(index+1,used);
      for (const [j,job] of jobs.entries()) if (left[j] && job.allowed.includes(slots[index])) {
        left[j]--;best=Math.max(best,brute(index+1,used+1));left[j]++;
      }
      return best;
    }
    const truth=(jobs.reduce((n,j)=>n+j.need,0)-brute(0,0))*15;
    if (truth) infeasible++;else feasible++;
    assert.equal(shortage(s),truth,'fixture '+scenario);
  }
  assert.ok(feasible>100 && infeasible>100);
  console.log('Quarter-hour oracle:',feasible,'feasible,',infeasible,'infeasible');
});

test('reading-source and category calibration reduce error on synthetic held-out work and resist one outlier',()=>{
  const s=workspace();
  const reading=(id:string,source:string):Assessment=>({...item(id,undefined),title:'Chapter',workload:{activity:'reading',source,quantity:10}});
  const slow=reading('next chemistry','Manual'),fast=reading('next novel','Novel');
  const problems={...item('next problems',undefined),workload:{activity:'problems',quantity:4} satisfies WorkloadInputs};
  s.assessments=[slow,fast,problems];
  const sizes=()=>[slow,fast,problems].map(a=>workloadModel(s).estimate(a).size);
  assert.deepEqual(sizes(),[40,40,60]);
  const observe=(a:Assessment,minutes:number,pagesRead?:number)=>{
    const finished={...a,id:'past'+s.logs.length,dueDate:date(-1)};
    s.assessments.push(finished);
    s.sessions.push({id:finished.id,courseId:'calculus',assessmentId:finished.id,title:'Study',status:'completed',durationMinutes:45,date:date(-1),mode:'flexible'});
    s.logs.push({id:'report'+finished.id,sessionId:finished.id,date:date(-1),status:'completed',outcome:'finished',actualMinutes:minutes,pagesRead});
  };
  observe(problems,600);
  assert.ok(sizes()[2]<=70);
  for(let i=0;i<10;i++){observe(slow,80,10);observe(fast,20,10);observe(problems,90);}
  const calibrated=sizes();
  assert.deepEqual(calibrated,[75,25,85]);
  observe(slow,900,10);
  assert.equal(sizes()[0],75);
  slow.workload!.useHistory=false;assert.equal(sizes()[0],40);
  slow.weightPercent=40;assert.equal(sizes()[0],40);
  slow.estimatedStudyMinutes=35;assert.equal(sizes()[0],35);
});

test('reports preserve unfinished work, allow a new remaining estimate, and release time after explicit completion',()=>{
  const s=workspace();
  const a=item('paper',60);
  s.assessments=[a];
  s.sessions=[{id:'logged',title:'Study',date:first,mode:'flexible',courseId:a.courseId,assessmentId:a.id,status:'completed',durationMinutes:60}];
  const log={id:'report',sessionId:'logged',date:first,actualMinutes:100,status:'completed' as const};
  s.logs=[log]; assert.equal(forecastWorkload(s).items[0].minutes,60);
  s.logs=[{...log,outcome:'progress'}];assert.equal(forecastWorkload(s).items[0].minutes,15);
  s.logs=[{...log,outcome:'struggling',remainingMinutes:95}];assert.equal(forecastWorkload(s).items[0].minutes,95);
  s.logs=[{...log,outcome:'finished'}];assert.deepEqual(forecastWorkload(s).items,[]);
});

test('joint week allocation brings distant work forward when the following week is spoken for',()=>{
  const s=workspace();
  s.profile.studyWorkload!.weeklyMinutes=120;
  s.assessments=[item('Project',120,11,0),item('Lab',120,11,7)];
  const out=forecastWorkload(s);
  assert.equal(shortage(s),0);
  assert.equal(out.items.find(i=>i.id==='Project')?.byWeek[first],120);
  const plan=allocate(s,first,date(11));
  const before=plan.sessions.filter(p=>p.date<date(7));
  assert.equal(before.reduce((n,p)=>n+p.durationMinutes,0),120);
  assert.ok(before.every(p=>p.assessmentId==='Project'));
  assert.equal(plan.unscheduledMinutes,0);
  s.profile.studyPlanning!.mode='timed';
  s.profile.studyPlanning!.requireBreaks=true;
  s.profile.preferredSessionMinutes=30;
  s.assessments=[item('Work',60,0)];
  assert.equal(shortage(s),5);
  s.profile.preferredSessionMinutes=60;
  s.assessments=[item('Essay',30,0),item('Quiz',30,0)];
  assert.ok(forecastWorkload(s).items.every(i=>i.status==='check-fit'));
  assert.ok(allocate(s,first,first).unscheduledMinutes>0);
});

test('short, uncertain, tight and comfortable estimates have distinct explanations',()=>{
  const s=workspace(), a=item('Reading',undefined,0);
  a.workload={activity:'reading',quantity:10};
  s.assessments=[a];
  const status=(until:string)=>{
    s.availability=[{id:'morning',weekday:1,startTime:'09:00',endTime:until}];
    return forecastWorkload(s).items[0].status;
  };
  assert.equal(status('09:15'),'short'); // below the lower sensitivity estimate of 20 minutes
  assert.equal(status('09:30'),'uncertain');
  assert.equal(status('09:50'),'tight');
  assert.equal(status('10:10'),'fits');
});

test('pacing affects daily recommendations while finish buffers can yield only to the actual deadline',()=>{
  const s=workspace(), a=item('Essay',45);
  s.assessments=[a];
  a.workload!.pacing='early';
  const early=allocate(s,first,date(4)).sessions[0].date;
  a.workload!.pacing='late';
  const late=allocate(s,first,date(4)).sessions[0].date;
  assert.ok(early<late);
  s.availability=s.availability.filter(w=>w.weekday===5);
  a.workload!.finishDaysEarly=1;
  const outlook=forecastWorkload(s).items[0];
  assert.equal(outlook.missing,0);
  assert.equal(outlook.finishAtRisk,true);
  assert.equal(allocate(s,first,date(4)).sessions[0].date,a.dueDate);
});

test('a new page report can revise another assignment without scheduling anything in on-request mode',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'motion-source-report-'));
  try {
    const store=await openStore(join(directory,'fixture.json'));
    const s=workspace();
    s.assessments=['Chapter one','Chapter two'].map((id,i)=>({...item(id,undefined,4+i),workload:{activity:'reading',quantity:40,source:'Biology'}}));
    await store.mutate(state=>Object.assign(state,s,{revision:state.revision}));
    const api=createServices(store);
    const log=await api.reportAssessmentWork({assessmentId:'Chapter one',sourceRevision:store.read().revision,actualMinutes:60,pagesRead:3,outcome:'progress'});
    const result=await api.getWorkloadOutlook({});
    assert.ok(result.items.find(i=>i.id==='Chapter two')!.estimate>=175);
    const suggestion=store.read().proposals.at(-1)!;
    if (suggestion.status==='pending') await api.applyScheduleChanges({proposalId:suggestion.id,approved:true});
    assert.ok(store.read().sessions.some(s=>s.assessmentId==='Chapter two' && s.status==='planned'));
    assert.ok(log.workloadEvidence);
    await store.mutate(state=>{state.profile.studyPlanning!.mode='on-request';});
    const before=store.read().sessions.filter(s=>s.status==='planned' && s.assessmentId==='Chapter two');
    await api.reportAssessmentWork({assessmentId:'Chapter one',sourceRevision:store.read().revision,actualMinutes:60,pagesRead:3,outcome:'finished'});
    assert.deepEqual(store.read().sessions.filter(s=>s.status==='planned' && s.assessmentId==='Chapter two'),before);
  } finally {await rm(directory,{recursive:true,force:true});}
});

test('workload service retains reviewed identities, rejects stale writes and makes forecast reads byte-preserving',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'motion-workload-'));
  try {
    const path=join(dir,'fixture.json'),s=workspace();
    s.profile.studyPlanning!.mode='on-request';
    s.academicActivities=[{id:'imported',courseId:'calculus',kind:'assessment',title:'Read pages',dueDate:date(4),optional:false,confirmed:true,
      evidence:[{page:1,text:'Read pages',method:'manual'}]}];
    s.assessments=[{...item('other',undefined),workload:{activity:'reading',source:'TEXT',quantity:10}}];
    await writeFile(path,JSON.stringify(s));
    const store=await openStore(path),api=createServices(store.scope(s.semester.id));
    const args={assessmentId:'imported',sourceRevision:store.read().revision,estimatedStudyMinutes:null,
      workload:{activity:'reading' as const,quantity:20,source:'Text',minutesPerPage:7,pacing:'late' as const}};
    assert.equal(schemas.saveWorkload.safeParse({...args,workload:{...args.workload,quantity:-1}}).success,false);
    await api.saveWorkload(args);
    await assert.rejects(api.saveWorkload(args),/Refresh/);
    const before=await readFile(path);
    const outlook=await api.getWorkloadOutlook({});
    assert.equal(outlook.items.find(i=>i.id==='imported')?.minutes,140);
    assert.equal(outlook.items.find(i=>i.id==='other')?.minutes,70);
    assert.deepEqual(await readFile(path),before);
    const reopened=(await openStore(path)).read();
    assert.deepEqual(reopened.academicActivities![0].evidence,s.academicActivities[0].evidence);
    assert.equal(reopened.academicActivities![0].workload?.pacing,'late');
    assert.equal(reopened.sessions.length,0);
    const record={assessmentId:'imported',sourceRevision:reopened.revision,actualMinutes:30,outcome:'progress' as const,pagesRead:3,remainingMinutes:110};
    const log=await api.reportAssessmentWork(record);
    await assert.rejects(api.reportAssessmentWork(record),/Refresh/);
    assert.equal(store.read().sessions.length,1);
    assert.equal(store.read().sessions[0].status,'completed');
    assert.equal(store.read().logs[0].sessionId,log.sessionId);
    assert.equal((await api.getWorkloadOutlook({})).items.find(i=>i.id==='imported')?.minutes,110);
    await api.saveWorkload({...args,sourceRevision:store.read().revision,remainingMinutes:45});
    assert.equal((await api.getWorkloadOutlook({})).items.find(i=>i.id==='imported')?.minutes,45);
    await api.reportAssessmentWork({...record,actualMinutes:10,pagesRead:1,remainingMinutes:undefined,outcome:'finished',sourceRevision:store.read().revision});
    assert.equal((await api.getWorkloadOutlook({})).items.some(i=>i.id==='imported'),false);
    assert.equal((await openStore(path)).read().logs.length,2);
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('independent study and extra actual minutes reconcile today safely without capacity-validation failure',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'motion-report-overflow-'));
  try {
    for (const mode of ['flexible','on-request'] as const) {
      const store=await openStore(join(dir,mode+'.json'));
      const s=workspace();
      s.profile.studyPlanning={...defaultStudyPlanning,mode};
      s.assessments=[item('essay',60,4,0),item('lab',60,4,0)];
      s.sessions=[
        {id:'s-essay',courseId:'calculus',assessmentId:'essay',title:'Essay',date:first,status:'planned',mode:'flexible',durationMinutes:30},
        {id:'s-lab',courseId:'calculus',assessmentId:'lab',title:'Lab',date:first,status:'planned',mode:'flexible',durationMinutes:30}
      ];
      await store.mutate(state=>Object.assign(state,s,{revision:state.revision}));
      const api=createServices(store);
      await api.reportAssessmentWork({assessmentId:'lab',sourceRevision:store.read().revision,actualMinutes:60,outcome:'finished'});
      const after=store.read();
      assert.equal(after.logs.length,1);
      assert.equal(after.sessions.some(x=>x.assessmentId==='lab' && x.status==='planned'),false);
      if (mode==='on-request') {
        assert.ok(after.sessions.filter(x=>x.status==='planned').length<=1,'on-request mode never invents new bookings');
      }
      validateSchedule(after,after.sessions,new Set(after.sessions.filter(x=>x.date>=first).map(x=>x.date)));
    }
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('conflicting or stale reservations never double-penalize capacity, and partial progress keeps reserved sessions',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'motion-reservation-'));
  try {
    const s=workspace();
    s.profile.studyWorkload!.weeklyMinutes=60;
    s.assessments=[item('essay',60,1,0)];
    // Reserved Monday 09:00-10:00, then a work shift blocks that exact slot.
    s.sessions=[{id:'res',courseId:'calculus',assessmentId:'essay',title:'Essay',date:first,status:'planned',mode:'timed',
      start:first+'T09:00:00-04:00',end:first+'T10:00:00-04:00',durationMinutes:60,reserved:true}];
    s.commitments=[{id:'shift',title:'Shift',category:'work',start:first+'T09:00:00-04:00',end:first+'T10:00:00-04:00'}];
    const out=forecastWorkload(s).items[0];
    assert.equal(out.reserved,0);
    assert.equal(out.missing,0,'Tuesday still has the full 60-minute weekly budget');
    assert.equal(out.status,'check-fit');
    // Stale reservation for an already-graded assessment must not consume weekly budget.
    s.commitments=[];
    s.assessments=[{...item('done',60,0,0),gradePercent:90},item('next',60,1,0)];
    s.sessions=[{id:'stale',courseId:'calculus',assessmentId:'done',title:'Done',date:first,status:'planned',mode:'timed',
      start:first+'T09:00:00-04:00',end:first+'T10:00:00-04:00',durationMinutes:60,reserved:true}];
    assert.equal(shortage(s),0);
    // Partial progress trims unreserved flexible sessions before a manually reserved timed session.
    const store=await openStore(join(dir,'retain.json'));
    const r=workspace();
    r.assessments=[item('paper',100,4,0)];
    const reservedStart=date(2)+'T09:00:00-04:00', reservedEnd=date(2)+'T10:00:00-04:00';
    r.sessions=[
      {id:'auto-1',courseId:'calculus',assessmentId:'paper',title:'Work',date:date(1),status:'planned',mode:'flexible',durationMinutes:40},
      {id:'manual-1',courseId:'calculus',assessmentId:'paper',title:'Work',date:date(2),status:'planned',mode:'timed',start:reservedStart,end:reservedEnd,durationMinutes:60,reserved:true}
    ];
    await store.mutate(state=>Object.assign(state,r,{revision:state.revision}));
    const api=createServices(store);
    await api.reportAssessmentWork({assessmentId:'paper',sourceRevision:store.read().revision,actualMinutes:40,outcome:'progress'});
    const kept=store.read().sessions.find(x=>x.id==='manual-1');
    assert.ok(kept && kept.mode==='timed' && kept.durationMinutes===60 && kept.start===reservedStart,'manual reservation preserved intact');
    assert.equal(store.read().sessions.some(x=>x.id==='auto-1'),false,'unreserved flexible session trimmed first');
  } finally {await rm(dir,{recursive:true,force:true});}
});

test('forecast avoids false check-fit or provisional warnings and ignores sub-minimum slot fragments',()=>{
  const s=workspace();
  s.profile.studyPlanning={...defaultStudyPlanning,mode:'flexible'};
  // Timed exam due Friday with open Mon-Thu in flexible mode should fit without due-day reservation warning.
  const exam=item('midterm',120,4,0);
  exam.start=date(4)+'T10:00:00-04:00'; exam.end=date(4)+'T11:00:00-04:00';
  s.assessments=[exam];
  const openExam=forecastWorkload(s).items[0];
  assert.equal(openExam.status,'fits');
  assert.equal(openExam.byDate[date(4)],undefined,'flexible witness keeps pre-exam work off exam due day when earlier days fit');
  // When ONLY exam due day has time before the exam, flexible mode flags check-fit honestly.
  s.availability=[{id:'fri',weekday:5,startTime:'08:00',endTime:'10:00'}];
  const tightExam=forecastWorkload(s).items[0];
  assert.equal(tightExam.missing,0);
  assert.equal(tightExam.status,'check-fit');
  assert.match(tightExam.fitNote ?? '',/Reserve a time/);
  // With requireBreaks and ample days, two 30m tasks do not falsely trigger check-fit.
  const b=workspace();
  b.profile.studyPlanning={...defaultStudyPlanning,mode:'timed',requireBreaks:true};
  b.assessments=[item('Essay',30,4,0),item('Quiz',30,4,0)];
  assert.ok(forecastWorkload(b).items.every(i=>i.status==='fits'));
  // Roster horizon marks only work that depends on unconfirmed dates provisional.
  const w=workspace();
  w.profile.workSchedule={knownThrough:date(2)};
  w.assessments=[item('Early',60,4,0),item('Later',60,10,7)];
  const wItems=forecastWorkload(w).items;
  assert.equal(wItems.find(i=>i.id==='Early')?.provisional,false);
  assert.equal(wItems.find(i=>i.id==='Later')?.provisional,true);
  // Sub-minimum 10m fragment cannot absorb 10m of untimed completed study.
  const f=workspace();
  f.availability=[{id:'tiny',weekday:1,startTime:'08:00',endTime:'08:10'},{id:'real',weekday:1,startTime:'09:00',endTime:'10:00'}];
  f.sessions=[{id:'done',courseId:'calculus',title:'Done',date:first,status:'completed',mode:'flexible',durationMinutes:30}];
  f.logs=[{id:'l1',sessionId:'done',date:first,status:'completed',actualMinutes:30,outcome:'progress'}];
  f.assessments=[item('Work',40,0,0)];
  assert.equal(shortage(f),10,'60m usable minus 30m untimed leaves 30m, so 40m work is 10m short');
});

test('realistic 5-course semester keeps forecast and allocator aligned with zero false warnings or starved deadlines',()=>{
  const timezone='America/Toronto';
  const semester={id:'fall-2026',label:'Fall 2026',start:'2026-09-01',end:'2026-12-18'};
  const ts=(day:string,clock:string)=>{const [h,m]=clock.split(':').map(Number);return new Date(instant(day,h*60+m,timezone)).toISOString();};
  const mkCourse=(id:string,code:string,difficulty:number,confidence:number):Course=>({id,code,name:code,color:'#6659ce',difficulty,confidence,currentGrade:0,targetGrade:85,details:{term:'Fall 2026',delivery:'In person',gradingMode:'weighted'}});
  const mkMeeting=(c:Course,kind:'lecture'|'tutorial'|'lab',weekdays:number[],startTime:string,endTime:string,startDate='2026-09-02',intervalWeeks=1):AcademicActivity=>({
    id:c.id+'-'+kind,courseId:c.id,kind,title:c.code+' '+kind,confirmed:true,optional:false,schedule:{startDate,endDate:'2026-12-04',weekdays,startTime,endTime,intervalWeeks}
  });
  const calculus=mkCourse('calculus','MATH 135',4,3),computing=mkCourse('computing','CS 110',4,3),biology=mkCourse('biology','BIOL 120',3,4),history=mkCourse('history','HIST 150',3,3),philosophy=mkCourse('philosophy','PHIL 104',3,4);
  const courses=[calculus,computing,biology,history,philosophy];
  const mk=(c:Course,rows:[string,string,string,number,number,[string,string]?][]):Assessment[]=>rows.map(([id,title,day,weightPercent,estimatedStudyMinutes,examTime])=>{
    const dueDate='2026-'+day;
    return {id:c.id+'-'+id,courseId:c.id,title,dueDate,weightPercent,estimatedStudyMinutes,gradePercent:null,...(examTime&&{start:ts(dueDate,examTime[0]),end:ts(dueDate,examTime[1])})};
  });
  const state:StudentContext={
    revision:0,semester,today:semester.start,
    profile:{id:'demo',name:'Alex',timezone,semesterStart:semester.start,semesterEnd:semester.end,preferredSessionMinutes:80,studyPreference:'afternoon',classGapStudy:{enabled:true,weekdays:[1,2,3,4,5]},studyPlanning:structuredClone(defaultStudyPlanning),studyWorkload:{weeklyMinutes:720,dailyMinutes:180,latestFinish:'19:30',restDays:[6,7],protectedEvenings:[5],minimumBreak:10}},
    courses,goals:courses.map(c=>({id:'g-'+c.id,courseId:c.id,targetGrade:85,weeklyMinutes:60})),
    availability:[{id:'mon',weekday:1,startTime:'11:00',endTime:'17:30'},{id:'tue',weekday:2,startTime:'11:00',endTime:'18:30'},{id:'wed',weekday:3,startTime:'11:00',endTime:'17:30'},{id:'thu',weekday:4,startTime:'11:00',endTime:'18:30'},{id:'fri',weekday:5,startTime:'10:30',endTime:'15:30'}],
    academicVersion:1,
    academicActivities:[
      mkMeeting(calculus,'lecture',[1,3,5],'09:30','10:20'),mkMeeting(calculus,'tutorial',[2],'13:30','14:20','2026-09-08'),
      mkMeeting(computing,'lecture',[1,3],'13:00','14:20'),mkMeeting(computing,'lab',[4],'15:00','16:50','2026-09-10'),
      mkMeeting(biology,'lecture',[2,4],'09:30','10:50'),mkMeeting(biology,'lab',[3],'15:00','17:50','2026-09-09',2),
      mkMeeting(history,'lecture',[2,4],'11:30','12:50'),mkMeeting(history,'tutorial',[5],'11:30','12:20','2026-09-11'),
      mkMeeting(philosophy,'lecture',[1,3],'10:30','11:50'),mkMeeting(philosophy,'tutorial',[5],'13:30','14:20','2026-09-11')
    ],
    academicExceptions:[{id:'labour-day',title:'Labour Day',kind:'cancellation',startDate:'2026-09-07',endDate:'2026-09-07'},{id:'reading-week',title:'Reading week',kind:'week',startDate:'2026-10-12',endDate:'2026-10-16'}],
    assessments:[
      ...mk(calculus,[['limits','Limits problem set','09-16',7,120],['derivatives','Derivatives quiz','09-28',5,55],['rates','Related rates problem set','10-07',8,150],['midterm','Calculus midterm','10-21',25,255,['18:00','19:30']],['optimization','Optimization problem set','11-06',10,150],['integrals','Integration quiz','11-26',5,65],['final','Calculus final exam','12-09',40,330,['09:00','12:00']]]),
      ...mk(computing,[['setup','Setup quiz','09-04',3,30],['loops','Loops assignment','09-25',10,160],['files','Files assignment','10-08',12,205],['midterm','Programming midterm','10-22',20,240,['17:30','19:00']],['testing','Unit testing assignment','11-13',10,130],['project','Transit project','12-02',20,330],['final','Programming final exam','12-15',25,300,['14:00','16:30']]]),
      ...mk(biology,[['population','Population lab worksheet','09-21',8,90],['selection','Natural selection quiz','10-01',7,60],['midterm','Ecology midterm','10-20',25,230,['17:00','18:30']],['report','Biodiversity lab report','11-09',15,210],['phylogeny','Phylogeny lab','11-23',10,110],['final','Ecology final exam','12-11',35,290,['13:30','16:00']]]),
      ...mk(history,[['source','Street map analysis','09-24',15,150],['midterm','Modern cities midterm','10-27',20,210,['17:00','18:30']],['bibliography','Annotated bibliography','11-05',15,160],['essay','Housing reform essay','11-27',30,340],['final','Modern cities final exam','12-17',20,210,['09:00','11:00']]]),
      ...mk(philosophy,[['arguments','Arguments quiz','09-18',5,50],['utilitarianism','Utilitarianism paper','10-02',15,160],['midterm','Ethical theories midterm','10-30',20,190,['15:30','17:00']],['case','Informed consent case','11-12',15,180],['essay','Distributive justice essay','12-04',20,290],['final','Ethics final exam','12-14',25,240,['09:00','11:00']]])
    ],
    documents:[],syllabusImports:[],commitments:[],sessions:[],logs:[],checkIns:[],proposals:[]
  };
  const out=forecastWorkload(state);
  assert.equal(out.items.length,31);
  assert.equal(out.items.filter(i=>i.missing>0).length,0);
  assert.equal(out.items.filter(i=>i.status==='check-fit').length,0,'zero false check-fit alarms across 31 realistic assessments');
  const plan=allocate(state,semester.start,semester.end);
  assert.equal(plan.unscheduledMinutes,0,'allocator matches feasible forecast with zero starved deadlines');
  assert.ok(plan.sessions.every(s=>calendarWeekday(s.date)<6),'protected weekends remain free');
  validateSchedule(state,plan.sessions,new Set(plan.sessions.map(s=>s.date)));
  const repeat=allocate({...state,sessions:plan.sessions},semester.start,semester.end);
  assert.deepEqual(repeat.sessions,plan.sessions,'repeat allocation has zero churn');
});

test('category parity, unnamed own-page pace, estimate override clearing correction, overdue/undated items and semester isolation',async()=>{
  assert.equal(workloadCategory({title:'Chapter 3 Reading Quiz',planningKind:undefined}),'exam');
  assert.equal(workloadCategory({title:'Chapter 3 Reading',planningKind:undefined}),'reading');
  const dir=await mkdtemp(join(tmpdir(),'motion-isolation-'));
  try {
    const store=await openStore(join(dir,'db.json'));
    const s=workspace();
    s.assessments=[
      {...item('unnamed-read',undefined,4,0),title:'Chapter 4 Reading',workload:{activity:'reading',quantity:20}},
      {...item('other-read',undefined,5,0),title:'Chapter 5 Reading',workload:{activity:'reading',quantity:20}},
      {...item('overdue',60,-2,-5),title:'Late lab'}
    ];
    s.academicActivities=[{id:'undated',courseId:'calculus',kind:'assessment',title:'TBA Reading',optional:false,confirmed:false}];
    await store.mutate(state=>Object.assign(state,s,{revision:state.revision}));
    const api=createServices(store);
    // Overdue ungraded work does not trigger false future shortages; undated item is counted and editable.
    const initial=await api.getWorkloadOutlook({});
    assert.equal(initial.undated,1);
    assert.equal(initial.items.some(i=>i.id==='overdue'),false);
    await api.saveWorkload({assessmentId:'undated',sourceRevision:store.read().revision,estimatedStudyMinutes:90,workload:{activity:'reading',quantity:15,source:'Reader',minutesPerPage:6}});
    assert.equal(store.read().academicActivities![0].estimatedStudyMinutes,90);
    // Unnamed reading adapts its own remaining pace from ownPages without leaking to another unnamed reading.
    await api.reportAssessmentWork({assessmentId:'unnamed-read',sourceRevision:store.read().revision,actualMinutes:40,pagesRead:5,outcome:'progress'});
    const afterOwn=await api.getWorkloadOutlook({});
    assert.ok(afterOwn.items.find(i=>i.id==='unnamed-read')!.estimate>80,'own reading pace updates from its own reported pages');
    assert.equal(afterOwn.items.find(i=>i.id==='other-read')!.estimate,80,'unnamed reading pages do not leak across separate readings');
    // Explicit estimate change clears stale remainingCorrection.
    await api.saveWorkload({assessmentId:'other-read',sourceRevision:store.read().revision,estimatedStudyMinutes:null,remainingMinutes:50,workload:{activity:'reading',quantity:20}});
    assert.equal((await api.getWorkloadOutlook({})).items.find(i=>i.id==='other-read')!.minutes,50);
    await api.saveWorkload({assessmentId:'other-read',sourceRevision:store.read().revision,estimatedStudyMinutes:120,workload:{activity:'reading',quantity:20}});
    assert.equal((await api.getWorkloadOutlook({})).items.find(i=>i.id==='other-read')!.minutes,120);
    // Semester isolation: another semester has clean outlook and wrong scope is rejected.
    const firstId=store.read().semester.id;
    const second=await api.createSemester({label:'Winter 2027',start:'2027-01-05',end:'2027-04-20'});
    await api.selectSemester({id:second.id});
    assert.equal((await api.getWorkloadOutlook({})).items.length,0);
    const wrongScope=createServices(store.scope(firstId));
    await assert.rejects(wrongScope.saveWorkload({assessmentId:'other-read',sourceRevision:store.read().revision,estimatedStudyMinutes:100,workload:{}}),/semester/i);
  } finally {await rm(dir,{recursive:true,force:true});}
});
