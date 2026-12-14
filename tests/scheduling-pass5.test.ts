import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSeed } from '../server/core/seed';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import { preview } from '../server/features/academic/services';
import { schemas } from '../server/core/validation';
import { calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { instant, localParts } from '../shared/calendarTime';
import { studyCapacity } from '../shared/studyCapacity';
import { defaultStudyWorkload } from '../shared/studyWorkload';
import type { Assessment, StudentContext, StudySession } from '../shared/types';
import { createLegacyDemo } from './legacy-demo';

const end = '2026-10-25';
const minute = 60_000;
const planned = (sessions: StudySession[]) => sessions.filter(s=>s.status==='planned');
const minutes = (sessions: StudySession[]) => sessions.reduce((n,s)=>n+s.durationMinutes,0);

function fixture(): StudentContext {
  const s = createLegacyDemo();
  s.commitments=[]; s.sessions=[]; s.logs=[]; s.assessments=[];
  s.profile.studyWorkload=structuredClone(defaultStudyWorkload);
  s.profile.preferredSessionMinutes=70;
  s.availability=Array.from({length:7},(_,i)=>({id:String(i),weekday:i+1,startTime:'08:00',endTime:'23:00'}));
  return s;
}

function assessment(s: StudentContext, course: number, patch: Partial<Assessment> = {}): Assessment {
  return {id:'assessment-'+course,courseId:s.courses[course].id,title:'Problem set',dueDate:'2026-10-24',
    weightPercent:30,gradePercent:null,estimatedStudyMinutes:160,...patch};
}

test('a quiet week leaves available hours free and schedules brief review for each course', () => {
  const s=fixture();
  s.goals.forEach(g=>g.weeklyMinutes=90);
  const a=allocate(s,s.today,end);
  assert.ok(minutes(a.sessions)>=60 && minutes(a.sessions)<=150);
  assert.ok(a.sessions.every(x=>calendarWeekday(x.date)<=5));
  assert.ok(s.courses.every(c=>a.sessions.some(x=>x.courseId===c.id)));
  assert.ok(a.sessions.every(x=>x.purpose==='active-recall' || x.purpose==='cumulative-review'));
  assert.deepEqual(allocate(structuredClone(s),s.today,end),a);
  assert.deepEqual(allocate({...s,sessions:a.sessions},s.today,end).sessions,a.sessions);
});

test('concurrent assessments compete inside the budget and exact deadlines, with rest and real breaks', () => {
  const s=fixture();
  const rule=s.profile.studyWorkload!;
  Object.assign(rule,{weeklyMinutes:450,dailyMinutes:100,latestFinish:'20:00',restDays:[7],protectedEvenings:[5]});
  s.courses.forEach(c=>{c.confidence=1;c.difficulty=5;});
  s.assessments=s.courses.map((_,i)=>assessment(s,i,i===0 ? {title:'Midterm',weightPercent:55,dueDate:'2026-10-22',
    start:'2026-10-22T12:00:00-04:00',end:'2026-10-22T14:00:00-04:00'} : {}));
  const snapshot=structuredClone(s);
  const result=allocate(s,s.today,end);
  assert.deepEqual(s,snapshot);
  assert.ok(minutes(result.sessions)<=450);
  assert.ok(result.studyShortfalls.length>0);
  const exam=s.assessments[0], prep=result.sessions.filter(x=>x.assessmentId===exam.id);
  assert.ok(new Set(prep.map(x=>x.date)).size>=2);
  assert.ok(prep.every(x=>x.mode==='timed' && Date.parse(x.end)<=Date.parse(exam.start!)));
  for(let date=s.today;date<=end;date=calendarDay(date,1)) {
    const day=result.sessions.filter(x=>x.date===date);
    assert.ok(minutes(day)<=100);
    assert.ok(calendarWeekday(date)!==7 || !day.length);
    const timed=day.filter(x=>x.mode==='timed').sort((a,b)=>Date.parse(a.start)-Date.parse(b.start));
    for(const [i,item] of timed.entries()) {
      const cutoff=calendarWeekday(date)===5 ? 17*60 : 20*60;
      assert.ok(localParts(Date.parse(item.end),s.profile.timezone).minutes<=cutoff);
      const previous=timed[i-1];
      if(previous) assert.ok(Date.parse(item.start)-Date.parse(previous.end)>=minute*(previous.durationMinutes<=25 ? 5 : previous.durationMinutes<=60 ? 10 : 20));
    }
  }
  validateSchedule(s,result.sessions,new Set(result.sessions.map(x=>x.date)));
  const revised=structuredClone(s);
  revised.courses[1].targetGrade=100;revised.courses[1].currentGrade=35;
  assert.ok(minutes(allocate(revised,revised.today,end).sessions)<=450);
});

test('a changed academic target can redistribute scarce study without raising planned time', () => {
  const s=fixture();
  s.courses=s.courses.slice(0,2);s.goals=s.goals.slice(0,2);
  s.courses.forEach(c=>Object.assign(c,{currentGrade:50,targetGrade:50,difficulty:3,confidence:3}));
  s.goals.forEach(g=>g.weeklyMinutes=90);
  s.availability=[{id:'one',weekday:2,startTime:'11:00',endTime:'11:30'}];
  const original=allocate(s,s.today,end);
  s.courses[1].targetGrade=85;
  const changed=allocate(s,s.today,end);
  assert.equal(original.sessions[0]?.courseId,s.courses[0].id);
  assert.equal(changed.sessions[0]?.courseId,s.courses[1].id);
  assert.equal(minutes(changed.sessions),minutes(original.sessions));
});

test('heavy work and vacation preserve personal time and campus gaps still support a useful review', () => {
  const s=fixture(), date=s.today, weekday=calendarWeekday(date);
  s.courses=s.courses.slice(0,1); s.goals=s.goals.slice(0,1);s.goals[0].weeklyMinutes=320;
  s.profile.classGapStudy={enabled:true,weekdays:[weekday]};
  s.academicActivities=[['09:00','10:00'],['12:00','13:00']].map(([startTime,endTime],i)=>({
    id:'lecture-'+i,courseId:s.courses[0].id,title:'Class',kind:'lecture',confirmed:true,optional:false,
    schedule:{startDate:date,endDate:date,weekdays:[weekday],startTime,endTime}
  }));
  s.availability=[{id:'after',weekday,startTime:'19:00',endTime:'23:00'},{id:'vacation',weekday:2,startTime:'09:00',endTime:'20:00'}];
  s.commitments=[
    {id:'work',category:'work',title:'Shift',start:date+'T13:30:00-04:00',end:date+'T19:00:00-04:00'},
    {id:'off',category:'timeOff',allDay:true,title:'Vacation',start:'2026-10-20T00:00:00-04:00',end:'2026-10-21T00:00:00-04:00'}
  ];
  const result=allocate(s,date,end);
  const gap=studyCapacity(s,date).derived[0];
  assert.ok(result.sessions.some(x=>x.purpose==='lecture-review' && x.mode==='timed' && Date.parse(x.start)>=gap.start && Date.parse(x.end)<=gap.end));
  assert.ok(minutes(result.sessions)<=75);
  assert.ok(result.sessions.every(x=>x.date===date));
  assert.equal(result.unscheduledMinutes,0,'unscheduled optional review is free time');
});

test('finite work responds to outcomes, and repeated missed review reduces optional effort', () => {
  const s=fixture();
  s.courses=s.courses.slice(0,1);s.goals=s.goals.slice(0,1);s.goals[0].weeklyMinutes=0;
  const item=assessment(s,0,{title:'Essay draft',estimatedStudyMinutes:125});
  s.assessments=[item];
  const evaluate=(state:StudentContext)=>allocate(state,state.today,end);
  const first=evaluate(s);
  assert.ok(minutes(first.sessions)>95 && minutes(first.sessions)<=125);
  assert.ok(first.sessions.every(x=>x.purpose==='writing'));
  const block=first.sessions[0];
  s.today=block.date;
  s.sessions=first.sessions.map(x=>x.id===block.id ? {...x,status:'completed'} : x);
  s.logs=[{id:'report',sessionId:block.id,date:s.today,status:'completed',outcome:'struggling',actualMinutes:block.durationMinutes}];
  const struggling=evaluate(s);
  assert.ok(minutes(planned(struggling.sessions))>0);
  s.logs[0]={...s.logs[0],outcome:'finished',actualMinutes:10};
  const finished=evaluate(s);
  assert.equal(planned(finished.sessions).length,0);
  assert.equal(finished.studyShortfalls.length,0);
  assert.deepEqual(finished.sessions,s.sessions.filter(x=>x.status==='completed'));

  const r=fixture();r.goals.forEach(g=>g.weeklyMinutes=95);
  const original=minutes(evaluate(r).sessions);
  for(let i=1;i<=3;i++) {
    const date=calendarDay(r.today,-i), id='miss-'+i;
    r.sessions.push({id,courseId:r.courses[0].id,date,durationMinutes:50,mode:'flexible',title:'Review',status:'missed'});
    r.logs.push({id:'log-'+i,sessionId:id,date,actualMinutes:0,status:'missed',outcome:'skipped'});
  }
  const reduced=evaluate(r);
  assert.ok(minutes(planned(reduced.sessions))<original);
  assert.ok(reduced.sessions.every(x=>x.title!=='Catch-up study'));
  assert.deepEqual(reduced.sessions.slice(0,3),r.sessions);
});

test('partial plans account for the rest of the week and an explicit exception still requires approval', () => {
  const s=fixture();
  s.profile.studyWorkload={...defaultStudyWorkload,weeklyMinutes:100,dailyMinutes:40,restDays:[7]};
  const logged:StudySession={id:'logged',courseId:s.courses[0].id,date:s.today,mode:'flexible',durationMinutes:45,status:'completed',title:'Review'};
  const plannedOutside:StudySession={...logged,id:'outside',date:'2026-10-23',durationMinutes:45,status:'planned'};
  s.sessions=[logged,plannedOutside];
  s.logs=[{id:'reported',sessionId:logged.id,date:s.today,actualMinutes:35,status:'completed',outcome:'progress'}];
  const part=allocate(s,'2026-10-20','2026-10-22');
  assert.ok(minutes(part.sessions.filter(x=>!s.sessions.some(old=>old.id===x.id)))<=20);
  const zone=s.profile.timezone, date='2026-10-21';
  const start=instant(date,900,zone);
  const moves=[{sessionId:plannedOutside.id,start:new Date(start).toISOString(),end:new Date(start+45*minute).toISOString()}];
  const proposal=preview(s,'Move into a free afternoon',{moves});
  assert.equal(proposal.studyLimitException,true);
  assert.equal(proposal.severity,'major');
  assert.deepEqual(s.profile.studyWorkload,{...defaultStudyWorkload,weeklyMinutes:100,dailyMinutes:40,restDays:[7]});
  assert.ok(schemas.logStudySession.safeParse({sessionId:'s',actualMinutes:20,status:'completed',outcome:'struggling'}).success);
  assert.ok(!schemas.logStudySession.safeParse({sessionId:'s',actualMinutes:20,status:'completed',outcome:'skipped'}).success);
});

test('the rebuilt demo is generated, contains outcomes and has a sustainable mix of study and life', () => {
  const s=createSeed(), future=planned(s.sessions);
  assert.ok(s.logs.some(l=>l.outcome==='finished'));
  assert.ok(s.logs.some(l=>l.outcome==='skipped'));
  assert.ok(future.some(x=>x.assessmentId==='midterm-calculus'));
  assert.ok(!future.some(x=>x.assessmentId==='trees-assignment'));
  assert.ok(future.every(x=>x.purpose && x.mode==='timed' && calendarWeekday(x.date)!==7));
  assert.ok(future.some(x=>x.mode==='timed' && studyCapacity(s,x.date).derived.some(g=>g.start<=Date.parse(x.start)&&g.end>=Date.parse(x.end))));
  assert.ok(s.commitments.some(x=>x.category==='work' && x.seriesId));
  validateSchedule(s,s.sessions,new Set(future.map(x=>x.date)));
});

test('recurring study windows remain usable across a spring-forward boundary', () => {
  const s=fixture(), date='2027-03-14';
  s.today=s.profile.semesterStart=date;s.profile.semesterEnd='2027-03-21';
  s.profile.studyWorkload={...defaultStudyWorkload,latestFinish:'03:30'};
  s.availability=[{id:'early',weekday:7,startTime:'02:20',endTime:'04:00'}];
  s.goals=s.goals.slice(0,1);s.goals[0].weeklyMinutes=210;
  const result=allocate(s,date,date);
  assert.ok(result.sessions.length>0);
  assert.ok(result.sessions.every(x=>x.mode==='timed' && Date.parse(x.start)>=Date.parse('2027-03-14T07:00Z') &&
    Date.parse(x.end)<=Date.parse('2027-03-14T07:30Z')));
});
