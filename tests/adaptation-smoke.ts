// Isolated academic integration scenarios; never opens the demo database.
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { schemas } from '../server/core/validation';
import { allocate,validateSchedule } from '../server/features/academic/engine';

const directory=await mkdtemp(join(tmpdir(),'motion-adaptation-'));
try {
  const path=join(directory,'db.json'), store=await openStore(path), api=createServices(store);
  await store.mutate(s=>{
    s.profile.semesterStart=s.today;s.profile.semesterEnd='2026-11-01';
    s.semester.start=s.today;s.semester.end=s.profile.semesterEnd;
    s.courses=s.courses.slice(0,1);s.goals=s.goals.slice(0,1);
    s.assessments=s.assessments.filter(a=>a.courseId==='calculus');
    s.sessions=[];s.logs=[];s.commitments=[];
    s.goals[0].weeklyMinutes=180;
  });
  const apply=async(reason:string)=>{const p=await api.previewScheduleChanges({reason});await api.applyScheduleChanges({proposalId:p.id,approved:true});return p;};
  await apply('initial plan');
  const initial=store.read();
  assert.equal((await apply('unchanged')).changes.length,0);
  const unchanged=await api.submitCheckIn({date:initial.today,confidence:{},note:'Plan still appropriate',reports:[]});
  assert.equal(unchanged.proposal.changes.length,0);assert.equal(unchanged.proposal.status,'applied');
  const today=store.read().sessions.filter(s=>s.date===initial.today&&s.status==='planned');
  assert.ok(today.length>=2);
  const reports=today.slice(0,2).map((s,i)=>({sessionId:s.id,status:'completed' as const,actualMinutes:i===0?Math.max(0,s.durationMinutes-20):s.durationMinutes+30}));
  const result=await api.submitCheckIn({date:initial.today,confidence:{},note:'Partial first session; extra work in the next',reports});
  await api.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
  assert.equal(store.read().sessions.filter(s=>s.title==='Catch-up study'&&s.status==='planned').length,0,'extra work cancels partial deficit');
  const beforeMinutes=initial.sessions.reduce((n,s)=>n+s.durationMinutes,0);
  const afterMinutes=store.read().sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0);
  const actual=reports.reduce((n,r)=>n+r.actualMinutes,0);
  assert.equal(afterMinutes,beforeMinutes-actual,'surplus reduces future workload exactly once');
  assert.equal((await apply('same reports')).changes.length,0);
  const later=store.read();later.today='2026-10-26';const withoutLogs=structuredClone(later);withoutLogs.logs=[];
  const laterMinutes=(s:typeof later)=>allocate(s,s.today,s.profile.semesterEnd).sessions.filter(x=>x.status==='planned'&&x.date>=s.today).reduce((n,x)=>n+x.durationMinutes,0);
  assert.equal(laterMinutes(later),laterMinutes(withoutLogs),'surplus consumed last week is not credited again');
  console.log(JSON.stringify({scenario:'partial plus extra',beforeMinutes,actual,futureMinutes:afterMinutes}));
  const history=store.read().sessions.filter(s=>s.status!=='planned'),logs=store.read().logs;
  await api.updateStudentProfile({patch:{preferredSessionMinutes:25,studyPreference:'evening'}});
  assert.equal(store.read().proposals.at(-1)?.sourceRevision,store.read().revision,'profile save publishes a fresh preview');
  assert.deepEqual(store.read().sessions.filter(s=>s.status!=='planned'),history);
  await apply('shorter evening sessions');
  assert.ok(store.read().sessions.filter(s=>s.status==='planned').every(s=>s.durationMinutes<=25));
  const next=store.read().sessions.find(s=>s.status==='planned'&&s.mode==='timed');assert.ok(next&&next.mode==='timed');
  if(next.mode!=='timed')throw new Error('Expected timed session');
  const commitment={id:'unexpected',title:'Unexpected work',start:next.start,end:next.end};
  const availability=store.read().availability.filter(a=>a.weekday!==7);
  assert.equal(schemas.updateAvailability.safeParse({availability,commitments:[commitment]}).success,true);
  await api.updateAvailability({availability,commitments:[commitment]});
  const reorganized=await apply('unexpected work and Sunday rest');
  assert.ok(reorganized.changes.length>0);
  validateSchedule(store.read(),store.read().sessions,new Set(store.read().sessions.filter(s=>s.status==='planned').map(s=>s.date)));
  assert.ok(store.read().sessions.filter(s=>s.status==='planned').every(s=>new Date(`${s.date}T12:00Z`).getUTCDay()!==0));
  console.log(JSON.stringify({scenario:'commitment',before:next,changes:reorganized.changes.filter(c=>c.sessionId===next.id)}));
  const course=store.read().courses[0];
  await api.saveCourse({...course,confidence:1,currentGrade:40});
  const stronger=allocate(store.read(),store.read().today,store.read().profile.semesterEnd);
  assert.ok(stronger.sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0)>store.read().sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0));
  await api.updateAcademicGoal({goalId:store.read().goals[0].id,targetGrade:70,weeklyMinutes:30});
  const reduced=await apply('lower weekly goal');assert.ok(reduced.changes.some(c=>c.before&&!c.after));
  assert.deepEqual(store.read().sessions.filter(s=>s.status!=='planned'),history);assert.deepEqual(store.read().logs,logs);
  assert.deepEqual(store.read().assessments,initial.assessments);
  assert.match((await api.getDailyBriefing({date:store.read().today})).text,/Priority courses:.*confidence.*Upcoming deadlines:.*catch-up/s);
  const reopened=await openStore(path);assert.deepEqual(reopened.read(),store.read());
  // An entire missed day is reported explicitly rather than rewriting past history.
  await store.mutate(s=>{s.today='2026-10-20';s.goals[0].weeklyMinutes=0;s.sessions.push(...['a','b'].map(id=>({id,courseId:'calculus',date:'2026-10-19',mode:'flexible' as const,durationMinutes:30,status:'planned' as const,title:'Study'})));});
  const missed=await api.submitCheckIn({date:'2026-10-20',confidence:{},note:'Missed yesterday',reports:['a','b'].map(sessionId=>({sessionId,status:'missed' as const,actualMinutes:0}))});
  await api.applyScheduleChanges({proposalId:missed.proposal.id,approved:true});
  assert.equal(store.read().sessions.filter(s=>s.title==='Catch-up study'&&s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0),50,'60 missed minus prior 10 surplus');
  assert.equal((await apply('repeat missed day')).changes.length,0);
  const listener=createServer();listener.listen(0,'127.0.0.1');await once(listener,'listening');
  const port=(listener.address() as import('node:net').AddressInfo).port;await new Promise<void>(resolve=>listener.close(()=>resolve()));
  const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port),DB_PATH:join(directory,'http.json'),UPLOAD_DIR:join(directory,'http-uploads')},stdio:['ignore','pipe','pipe'],windowsHide:true});
  let startup='';child.stderr.on('data',data=>startup+=String(data));
  try {
    await new Promise<void>((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error(`HTTP smoke server startup timed out: ${startup}`)),60000);
      child.once('error',reject);child.once('exit',code=>{clearTimeout(timeout);reject(new Error(`HTTP smoke server exited ${code}`));});
      child.stdout.on('data',data=>{if(String(data).includes('Motion API')){clearTimeout(timeout);resolve();}});
    });
    const call=async(name:string,input:unknown,status=200)=>{
      const response=await fetch(`http://127.0.0.1:${port}/api/services/${name}`,{method:'POST',headers:{'Content-Type':'application/json','X-Semester-Id':'fall-2026'},body:JSON.stringify(input)});
      assert.equal(response.status,status);return (await response.json()).data;
    };
    const context=await call('getStudentContext',{});
    await call('updateAvailability',{availability:context.availability,commitments:[{id:'bad',title:'Bad',start:'2026-10-20T16:00:00-04:00',end:'2026-10-20T15:00:00-04:00'}]},400);
    const checkIn=await call('submitCheckIn',{date:context.today,confidence:{calculus:1},note:'Missed calculus',reports:[{sessionId:'today-calculus',actualMinutes:0,status:'missed'}]});
    await call('applyScheduleChanges',{proposalId:checkIn.proposal.id,approved:false},400);
    await call('applyScheduleChanges',{proposalId:checkIn.proposal.id,approved:true});
    const refreshed=await call('getStudentContext',{});assert.ok(refreshed.sessions.some((s:{title:string})=>s.title==='Catch-up study'));
    assert.deepEqual(refreshed.assessments,context.assessments);
    assert.match((await call('getDailyBriefing',{date:context.today})).text,/Outstanding catch-up/);
    console.log('PASS: isolated HTTP check-in → major approval rejection → approved application → refreshed context and briefing; invalid commitments rejected.');
  } finally {const exited=once(child,'exit');child.kill();await exited;}
  console.log('PASS: no-change, partial/extra credit, profile, commitments, rest day, confidence/grade, goal reduction, history/deadlines, persistence, missed-day recovery.');
} finally {await rm(directory,{recursive:true,force:true});}
