// Isolated academic integration scenarios; never opens the demo database.
import assert from 'node:assert/strict';
import { mkdtemp,rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { schemas } from '../server/core/validation';
import { allocate,validateSchedule } from '../server/features/academic/engine';
import { apiVersion,apiVersionHeader } from '../shared/runtime';

const directory=await mkdtemp(join(tmpdir(),'motion-adaptation-'));
try {
  const path=join(directory,'db.json'), store=await openStore(path), api=createServices(store);
  await store.mutate(s=>{
    s.profile.semesterStart=s.today;s.profile.semesterEnd='2026-11-01';
    s.semester.start=s.today;s.semester.end=s.profile.semesterEnd;
    s.courses=s.courses.slice(0,1);s.goals=s.goals.slice(0,1);
    s.assessments=[{id:'assignment',courseId:'calculus',title:'Problem set',dueDate:'2026-10-24',
      weightPercent:30,gradePercent:null,estimatedStudyMinutes:225}];
    s.sessions=[];s.logs=[];s.commitments=[];s.academicActivities=[];
    s.profile.classGapStudy={enabled:false};
    delete s.profile.studyPlanning;
    s.goals[0].weeklyMinutes=90;
  });
  const apply=async(reason:string)=>{
    const p=await api.previewScheduleChanges({reason});
    await api.applyScheduleChanges({proposalId:p.id,approved:true});
    return p;
  };
  await apply('initial plan');
  const initial=store.read();
  assert.equal((await apply('unchanged')).changes.length,0);
  const unchanged=await api.submitCheckIn({date:initial.today,confidence:{},note:'Plan still appropriate',reports:[]});
  assert.equal(unchanged.proposal.changes.length,0);
  assert.equal(unchanged.proposal.status,'applied');
  const today=initial.sessions.find(s=>s.assessmentId==='assignment' && s.date===initial.today);
  assert.ok(today);
  const partial=await api.submitCheckIn({date:initial.today,confidence:{},note:'Some problems still need work',
    reports:[{sessionId:today.id,status:'completed',outcome:'struggling',actualMinutes:today.durationMinutes}]});
  await api.applyScheduleChanges({proposalId:partial.proposal.id,approved:true});
  assert.equal(store.read().logs.at(-1)?.outcome,'struggling');
  assert.ok(store.read().sessions.some(s=>s.assessmentId==='assignment' && s.status==='planned'));
  const nextDay=store.read().sessions.find(s=>s.status==='planned' && s.assessmentId==='assignment' && s.date>initial.today);
  assert.ok(nextDay);
  await store.mutate(s=>{s.today=nextDay.date;});
  const result=await api.submitCheckIn({date:nextDay.date,confidence:{},note:'Finished early',
    reports:[{sessionId:nextDay.id,status:'completed',outcome:'finished',actualMinutes:10}]});
  await assert.rejects(api.applyScheduleChanges({proposalId:result.proposal.id,approved:false}),/Approve/);
  await api.applyScheduleChanges({proposalId:result.proposal.id,approved:true});
  assert.ok(!store.read().sessions.some(s=>s.assessmentId==='assignment' && s.status==='planned' && s.date>=nextDay.date));
  assert.equal(store.read().logs.at(-1)?.actualMinutes,10);
  assert.equal((await apply('same reports')).changes.length,0);

  const history=store.read().sessions.filter(s=>s.status!=='planned'),logs=store.read().logs;
  await api.updateStudentProfile({patch:{preferredSessionMinutes:25,studyPreference:'evening'}});
  assert.equal(store.read().proposals.at(-1)?.sourceRevision,store.read().revision);
  await apply('shorter evening sessions');
  const active=store.read();
  assert.ok(active.sessions.filter(s=>s.status==='planned' && s.date>=active.today).every(s=>s.durationMinutes<=25));
  const next=active.sessions.find(s=>s.date>=active.today && s.status==='planned' && s.mode==='timed');
  assert.ok(next?.mode==='timed');
  const commitment={id:'unexpected',title:'Unexpected work',start:next.start,end:next.end};
  const availability=active.availability.filter(a=>a.weekday!==7);
  assert.equal(schemas.updateAvailability.safeParse({availability,commitments:[commitment]}).success,true);
  await api.updateAvailability({availability,commitments:[commitment]});
  const reorganized=store.read().proposals.at(-1)!;
  assert.ok(reorganized.changes.length>0);
  if(reorganized.status==='pending') await api.applyScheduleChanges({proposalId:reorganized.id,approved:true});
  const reorganizedState=store.read();
  const future=reorganizedState.sessions.filter(s=>s.status==='planned' && s.date>=reorganizedState.today);
  validateSchedule(reorganizedState,reorganizedState.sessions,new Set(future.map(s=>s.date)));
  assert.ok(future.every(s=>new Date(s.date+'T12:00Z').getUTCDay()!==0));

  const course=store.read().courses[0];
  await api.saveCourse({...course,confidence:1,currentGrade:40});
  const weaker=store.read(), suggested=allocate(weaker,weaker.today,weaker.profile.semesterEnd);
  assert.equal(suggested.sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0),
    weaker.sessions.filter(s=>s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0),'a single low signal does not create more study');
  await api.updateAcademicGoal({goalId:weaker.goals[0].id,weeklyMinutes:0});
  assert.ok((await apply('remove optional review')).changes.some(c=>c.before&&!c.after));
  assert.deepEqual(store.read().sessions.filter(s=>s.status!=='planned'),history);
  assert.deepEqual(store.read().logs,logs);
  assert.deepEqual(store.read().assessments,initial.assessments);
  assert.match((await api.getDailyBriefing({date:store.read().today})).text,/finished.*Problem set/);
  assert.deepEqual((await openStore(path)).read(),store.read());
  console.log('PASS: assessment progress, early finish, unchanged preview, preferences, rest, work conflict, saved history and restart.');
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
      const response=await fetch(`http://127.0.0.1:${port}/api/services/${name}`,{method:'POST',headers:{'Content-Type':'application/json','X-Semester-Id':'fall-2026',[apiVersionHeader]:apiVersion},body:JSON.stringify(input)});
      assert.equal(response.headers.get(apiVersionHeader),apiVersion);
      assert.equal(response.status,status);return (await response.json()).data;
    };
    const origin = 'http://127.0.0.1:' + port;
    assert.deepEqual(await (await fetch(origin + '/api/health')).json(), { ok: true, mode: 'engine' });
    assert.equal((await fetch(origin + '/api/voice/command', { method: 'POST' })).status, 404);
    const context=await call('getStudentContext',{});
    await call('updateAvailability',{availability:context.availability,commitments:[{id:'bad',title:'Bad',start:'2026-10-20T16:00:00-04:00',end:'2026-10-20T15:00:00-04:00'}]},400);
    const demoPrep=context.sessions.find((s:{date:string;assessmentId?:string})=>s.date===context.today && s.assessmentId==='midterm-calculus');
    assert.ok(demoPrep);
    await call('logStudySession',{sessionId:demoPrep.id,actualMinutes:20,status:'missed',outcome:'skipped'},400);
    const checkIn=await call('submitCheckIn',{date:context.today,confidence:{calculus:1},note:'Finished my calculus prep',
      reports:[{sessionId:demoPrep.id,actualMinutes:15,status:'completed',outcome:'finished'}]});
    assert.equal(checkIn.proposal.status,'applied','day-only recovery can apply after the explicit check-in');
    await call('applyScheduleChanges',{proposalId:checkIn.proposal.id,approved:false});
    const refreshed=await call('getStudentContext',{});
    assert.equal(refreshed.logs.at(-1).outcome,'finished');
    assert.ok(!refreshed.sessions.some((s:{assessmentId?:string;status:string})=>s.assessmentId==='midterm-calculus' && s.status==='planned'));
    assert.deepEqual(refreshed.assessments,context.assessments);
    assert.match((await call('getDailyBriefing',{date:context.today})).text,/finished.*Calculus midterm/);
    const change = { kind: 'add', title: 'Reading break', timeOff: true, start: '2026-10-20T15:00:00-04:00', end: '2026-10-20T17:00:00-04:00' };
    const timeOff = await call('previewCommitmentChange', change);
    assert.equal(timeOff.severity, 'major');
    assert.deepEqual((await call('getStudentContext', {})).commitments, context.commitments);
    await call('applyScheduleChanges', { proposalId: timeOff.id, approved: false }, 400);
    await call('applyScheduleChanges', { proposalId: timeOff.id, approved: true });
    const booked = await call('getStudentContext', {});
    assert.ok(booked.commitments.some((c: { title: string }) => c.title === change.title));
    assert.deepEqual(booked.logs, refreshed.logs);
    assert.deepEqual(booked.assessments, refreshed.assessments);
    const outdated=await fetch(origin+'/api/services/saveStudyPreferences',{method:'POST',headers:{'Content-Type':'application/json',[apiVersionHeader]:'old'},body:'{}'});
    assert.equal(outdated.status,409);
    const profile={name:booked.profile.name,preferredSessionMinutes:booked.profile.preferredSessionMinutes,studyPreference:booked.profile.studyPreference,classGapStudy:{enabled:true,weekdays:[1,2]},studyWorkload:{...booked.profile.studyWorkload,weeklyMinutes:600,restDays:[5,7]}};
    const availability=booked.availability.filter((window:{weekday:number})=>window.weekday!==7);
    await call('saveStudyPreferences',{profile,availability});
    const saved=await call('getStudentContext',{});
    assert.deepEqual(saved.availability,availability);
    assert.deepEqual(saved.profile.classGapStudy,profile.classGapStudy);
    assert.deepEqual(saved.profile.studyWorkload,profile.studyWorkload);
    const Zip=createRequire(import.meta.url)('adm-zip');
    const zip=new Zip();
    zip.addFile('[Content_Types].xml',Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
    zip.addFile('word/document.xml',Buffer.from('<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Course code: BIO 201</w:t></w:r></w:p><w:p><w:r><w:t>Course name: Applied Biology</w:t></w:r></w:p><w:p><w:r><w:t>Fall 2026</w:t></w:r></w:p></w:body></w:document>'));
    const upload={filename:'BIO 201.docx',pdfBase64:zip.toBuffer().toString('base64')};
    const syllabus=await call('importSyllabus',upload);
    assert.equal(syllabus.draft.courseCode,'BIO 201');
    const imported=await call('confirmSyllabus',{...upload,draft:syllabus.draft,importKey:syllabus.importKey,sourceRevision:syllabus.sourceRevision,semesterId:syllabus.semesterId});
    const withSyllabus=await call('getStudentContext',{});
    assert.ok(withSyllabus.documents.some((d:{id:string;filename:string})=>d.id===imported.documentId&&d.filename===upload.filename));
    console.log('PASS: HTTP DOCX upload and confirmation, availability save and refresh, and outdated client rejected.');
    console.log('PASS: HTTP time-off preview, major approval and atomic booking.');
    console.log('PASS: isolated HTTP check-in → automatic flexible recovery → refreshed context and briefing; invalid commitments rejected.');
  } finally {const exited=once(child,'exit');child.kill();await exited;}

} finally {await rm(directory,{recursive:true,force:true});}
