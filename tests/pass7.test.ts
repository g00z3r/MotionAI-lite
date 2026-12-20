import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createSeed } from '../server/core/seed';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { allocate, validateSchedule } from '../server/features/academic/engine';
import { defaultStudyPlanning, defaultStudyWorkload } from '../shared/studyWorkload';
import { calendarDay, calendarWeekday } from '../shared/academicCalendar';
import { instant } from '../shared/calendarTime';
import type { Assessment, StudentContext } from '../shared/types';

const monday = '2026-11-02';
const due = '2026-11-13';
const dateTime = (date: string, hours: number) => new Date(instant(date,hours*60,'America/Toronto')).toISOString();

function workspace(): StudentContext {
  const state = createSeed();
  state.today = monday;
  state.courses = state.courses.slice(0,1);
  state.goals = state.goals.slice(0,1);
  state.assessments = [];
  state.sessions = [];
  state.logs = [];
  state.academicActivities = [];
  state.commitments = [];
  state.profile.classGapStudy = {enabled:false};
  state.profile.studyPlanning = {...defaultStudyPlanning, mode: 'flexible'};
  state.profile.studyWorkload = {...defaultStudyWorkload, latestFinish:'17:00', restDays:[6,7]};
  state.availability = Array.from({length:7},(_,i)=>({id:'day'+i, weekday:i+1,startTime:'13:00',endTime:'17:00'}));
  return state;
}
const assessment = (id: string,title: string,patch: Partial<Assessment> = {}): Assessment =>
  ({id,title,courseId:'calculus',dueDate:due,weightPercent:20,gradePercent:null,estimatedStudyMinutes:65,...patch});

test('a quiet week stays open, including around weekend shifts; assessment demand uses distinct lead windows',()=>{
  const s = workspace();
  const saturday=calendarDay(monday,5);
  s.commitments.push({id:'shift',title:'Weekend shift',category:'work',start:dateTime(saturday,10),end:dateTime(saturday,18)});
  assert.deepEqual(allocate(s,monday,calendarDay(monday,6)).sessions,[]);
  s.assessments = [
    assessment('essay','Essay',{estimatedStudyMinutes:150}),
    assessment('quiz','Quiz'),
    assessment('test','Test'),
    assessment('mid','Midterm',{preparationDays:2}),
    assessment('final','Final Exam',{dueDate:'2026-11-30'})
  ];
  const result=allocate(s,monday,s.profile.semesterEnd);
  assert.ok(result.sessions.some(item=>item.assessmentId==='essay'&&item.purpose==='writing'));
  assert.ok(result.sessions.every(item=>item.mode==='flexible'&&calendarWeekday(item.date)<6));
  for (const [id,lead] of [['quiz',3],['test',7],['mid',2],['final',21]] as const) {
    const preparation=result.sessions.filter(item=>item.assessmentId===id);
    assert.ok(preparation.length,id);
    const deadline=s.assessments.find(row=>row.id===id)!.dueDate;
    assert.ok(preparation.every(item=>item.date>=calendarDay(deadline,-lead)&&item.date<=deadline),id);
  }
  validateSchedule(s,result.sessions,new Set(result.sessions.map(item=>item.date)));
});

test('a flexible plan fits actual windows and timed mode only adds breaks when required',()=>{
  const s=workspace();
  s.assessments=[assessment('essay','Essay',{dueDate:monday,estimatedStudyMinutes:90})];
  s.availability=[{id:'first',weekday:1,startTime:'13:00',endTime:'14:00'},
    {id:'second',weekday:1,startTime:'15:00',endTime:'15:30'}];
  const result=allocate(s,monday,monday);
  assert.equal(result.sessions.reduce((sum,item)=>sum+item.durationMinutes,0),90);
  assert.ok(result.sessions.every(item=>item.mode==='flexible'&&item.durationMinutes<=60));
  const [first,second]=result.sessions;
  assert.throws(()=>validateSchedule(s,[{...first,durationMinutes:45},{...second,durationMinutes:45}],new Set([monday])),/remaining capacity/);
  s.availability=[{id:'afternoon',weekday:1,startTime:'13:00',endTime:'14:30'}];
  s.profile.preferredSessionMinutes=45;
  s.profile.studyPlanning={...defaultStudyPlanning,mode:'timed'};
  const timed=allocate(s,monday,monday).sessions;
  assert.ok(timed[0].mode==='timed'&&timed[1].mode==='timed'&&timed[0].end===timed[1].start);
  s.profile.studyPlanning.requireBreaks=true;
  const spaced=allocate(s,monday,monday);
  assert.ok(spaced.unscheduledMinutes>0);
});

test('assessment completion releases suggestions, repeated postponement is stored, and reserved time survives switching',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'motion-pass7-'));
  const path=join(directory,'db.json');
  try {
    const s=workspace();
    // Include Friday as an actionable due date and leave capacity on Monday to Thursday.
    s.assessments=[assessment('essay','Essay',{dueDate:calendarDay(monday,4),estimatedStudyMinutes:65})];
    await writeFile(path,JSON.stringify(s));
    const store=await openStore(path), api=createServices(store);
    const generated=await api.generateSemesterPlan({start:monday,end:calendarDay(monday,4)});
    await api.applyScheduleChanges({proposalId:generated.id,approved:true});
    const original=store.read().sessions[0];
    assert.equal(original.mode,'flexible');
    for (const offset of [1,2]) {
      const moved=await api.previewScheduleChanges({reason:'Choose a later day',applyIfSimple:true,
        intent:{postpone:{sessionId:original.id,date:calendarDay(original.date,offset)}}});
      assert.equal(moved.status,'applied');
    }
    const postponed=store.read().sessions.find(item=>item.id===original.id)!;
    assert.equal(postponed.postponements,2);
    const start=dateTime(postponed.date,13);
    const end=new Date(Date.parse(start)+postponed.durationMinutes*60_000).toISOString();
    const reserved=await api.previewScheduleChanges({reason:'Reserve time',applyIfSimple:true,intent:{moves:[{sessionId:postponed.id,start,end}]}});
    assert.equal(reserved.status,'applied');
    const booked=store.read().sessions.find(item=>item.id===original.id)!;
    assert.equal(booked.reserved,true);
    const changeMode=async(mode:typeof defaultStudyPlanning.mode)=>{
      const {profile,availability}=store.read();
      const {name,preferredSessionMinutes,studyPreference,classGapStudy,studyWorkload}=profile;
      await api.saveStudyPreferences({profile:{name,preferredSessionMinutes,studyPreference,classGapStudy,studyWorkload,
        studyPlanning:{...defaultStudyPlanning,mode}},availability});
      const proposal=store.read().proposals.at(-1);
      if (proposal?.status==='pending') await api.applyScheduleChanges({proposalId:proposal.id,approved:true});
      assert.deepEqual(store.read().sessions.find(item=>item.id===booked.id),booked);
    };
    await changeMode('timed');
    await changeMode('on-request');
    const beforeRequest=store.read().sessions;
    const {gradePercent,...input}=assessment('new','New project',{id:undefined,dueDate:due});
    await api.saveAssessment(input);
    assert.deepEqual(store.read().sessions,beforeRequest);
    await changeMode('flexible');
    await store.mutate(state=>{state.today=postponed.date;});
    await api.logStudySession({sessionId:booked.id,actualMinutes:15,status:'completed',outcome:'finished'});
    const reopened=(await openStore(path)).read();
    assert.equal(reopened.sessions.find(item=>item.id===booked.id)?.status,'completed');
    assert.equal(reopened.sessions.some(item=>item.assessmentId==='essay'&&item.status==='planned'),false);
    assert.equal(reopened.logs.at(-1)?.sessionId,booked.id);
  } finally {
    await rm(directory,{recursive:true,force:true});
  }
});
