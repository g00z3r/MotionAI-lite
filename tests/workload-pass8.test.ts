import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLegacyDemo } from './legacy-demo';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { workloadModel } from '../server/features/academic/workloadEstimate';
import { allocate } from '../server/features/academic/engine';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { schemas } from '../server/core/validation';
import { calendarDay } from '../shared/academicCalendar';
import { defaultStudyPlanning, defaultStudyWorkload } from '../shared/studyWorkload';
import type { Assessment, WorkloadInputs } from '../shared/types';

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
