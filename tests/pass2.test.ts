import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand as command} from '../server/features/accountability/assistant';
import {clearVoiceSession} from '../server/features/accountability/conversation/state';
import {schemas} from '../server/core/validation';
import {localTimestamp} from '../server/features/accountability/conversation/resolution';
import {createHash} from 'node:crypto';
import {samplePdf} from './pdf-fixture';

async function fixture() {
 const dir=await mkdtemp(join(tmpdir(),'motion-brain-')),path=join(dir,'db.json');
 const store=await openStore(path),services=createServices(store),sessionId=crypto.randomUUID();
 const talk=(text:string)=>command(services,{text,sessionId});
 return {dir,path,store,services,sessionId,talk,cleanup:()=>rm(dir,{recursive:true,force:true})};
}
test('context selection, correction, interruption, cancellation and undo preserve unrelated later work',async()=>{
 const f=await fixture();try{
 const a=await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T13:00:00-04:00',end:'2026-10-20T14:00:00-04:00'});
 const b=await f.services.addCommitment({title:'Meeting with Pat',start:'2026-10-20T15:00:00-04:00',end:'2026-10-20T16:00:00-04:00'});
 const before=f.store.read();
 assert.match((await f.talk("My meeting's cancelled")).reply,/Which commitment/);assert.deepEqual(f.store.read(),before);
 assert.match((await f.talk('the first one')).reply,/Rob/);
 await f.talk('Show my progress');
 assert.match((await f.talk('Nah, the other one')).reply,/Pat/);
 const cancelled=await f.talk('Cancel it');assert.equal(cancelled.mutated,true);assert.ok(f.store.read().commitments.some(c=>c.id===a.id));assert.ok(!f.store.read().commitments.some(c=>c.id===b.id));
 await f.services.updateStudentProfile({patch:{name:'Later Name'}});
 assert.equal((await f.talk('undo')).mutated,true);assert.ok(f.store.read().commitments.some(c=>c.id===b.id));assert.equal(f.store.read().profile.name,'Later Name');assert.deepEqual(f.store.read().logs,before.logs);
 }finally{await f.cleanup();}
});
test('missing slots retain facts through restart and topic resumption; conversational course matches manual outcome',async()=>{
 const f=await fixture();try{
 let r=await f.talk('Add a course named "Biology" code BIO101');assert.match(r.reply,/color/);
 const before=f.store.read();await f.talk('Show my progress');assert.deepEqual(f.store.read(),before);
 await f.talk('resume');await f.talk('#3366cc');
 clearVoiceSession(f.sessionId);
 const restarted=createServices(await openStore(f.path));
 r=await command(restarted,{text:'3',sessionId:f.sessionId});assert.match(r.reply,/confident/);
 await command(restarted,{text:'4',sessionId:f.sessionId});r=await command(restarted,{text:'88 percent',sessionId:f.sessionId});
 assert.equal(r.mutated,true);const context=await restarted.getStudentContext({});
 assert.ok(context.courses.some(c=>c.name==='Biology'&&c.code==='BIO101'&&c.confidence===4&&c.targetGrade===88));
 assert.ok(context.goals.some(g=>g.courseId===context.courses.at(-1)?.id));assert.deepEqual(context.logs,before.logs);
 }finally{await f.cleanup();}
});
test('dissatisfaction investigates without mutation; weekend alternative is concrete and stays approval gated',async()=>{
 const f=await fixture();try{
 await f.services.updateAcademicGoal({goalId:'goal-calculus',targetGrade:85,weeklyMinutes:300});
 await f.talk('Set physics confidence to 4');
 const before=f.store.read();const r=await f.talk("Yeah no Mr. Motion, this five hours a week thing isn't gonna work.");assert.match(r.reply,/workload|days|length/);assert.deepEqual(f.store.read(),before);
 assert.match(r.reply,/Calculus II/);
 const saved=await f.talk('Weekends sound good');assert.equal(saved.mutated,true,saved.reply);assert.match(saved.reply,/Other courses/);
 assert.deepEqual(f.store.read().availability,before.availability);assert.deepEqual(f.store.read().goals.find(g=>g.courseId==='calculus')?.studyWeekdays,[6,7]);assert.equal(f.store.read().goals.find(g=>g.courseId==='calculus')?.weeklyMinutes,300);
 assert.deepEqual(f.store.read().sessions,before.sessions);assert.ok(saved.schedule?.needsApproval);
 const applied=await f.talk('yes');assert.equal(applied.mutated,true,applied.reply);
 assert.ok(f.store.read().sessions.filter(s=>s.courseId==='calculus'&&s.status==='planned'&&s.date>=before.today).every(s=>[0,6].includes(new Date(s.date+'T12:00Z').getUTCDay())));
 assert.deepEqual(f.store.read().logs,before.logs);
 }finally{await f.cleanup();}
});
test('negative, uncertain and hypothetical inputs never change academic records or revision',async()=>{
 const f=await fixture();try{
 for(const text of ["Actually don't cancel it",'Maybe remove the meeting',"I might be working tomorrow",'What if calculus study moved to tomorrow?','Do not record a grade of 90 percent','Never delete my file','Suppose I moved calculus to Friday']) {
  const before=f.store.read();const r=await f.talk(text);assert.equal(r.mutated,false,text);assert.equal(r.pendingAction,undefined,text);assert.deepEqual(f.store.read(),before,text);
 }
 const before=f.store.read();await f.services.simulateScheduleChanges({reason:'A narrative [POSTPONE_DAY:2026-10-19] is not executable',intent:{excludeCourseDates:[{courseId:'calculus',date:before.today}]}});assert.deepEqual(f.store.read(),before);
 assert.equal(schemas.previewScheduleChanges.safeParse({reason:'bad',intent:{excludeDates:['2026-02-30']}}).success,false);
 }finally{await f.cleanup();}
});
test('grades, assessment creation, goals, preferences and semester lifecycle use validated shared services',async()=>{
 const f=await fixture();try{
 assert.equal((await f.talk('My calculus midterm came back at 82 percent')).mutated,true);assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,82);
 const assessment=await f.talk('Add "Problem set 7" for calculus due November 12, 2026 worth 12 percent');assert.equal(assessment.mutated,true,assessment.reply);
 assert.equal((await f.talk('Change my calculus goal to 90 percent and 3 hours per week')).mutated,true);
 assert.equal(f.store.read().goals.find(g=>g.courseId==='calculus')?.weeklyMinutes,180);
 await f.talk('Call me Sam');assert.equal(f.store.read().profile.name,'Sam');
 await f.talk('I prefer 25 minute sessions in the morning');assert.equal(f.store.read().profile.preferredSessionMinutes,25);
 const created=await f.talk('Create semester "Winter 2027" from January 4, 2027 to April 30, 2027');assert.equal(created.mutated,true,created.reply);
 assert.match((await f.talk('List my semesters')).reply,/Winter 2027/);
 const select=await f.talk('Switch to Winter 2027');assert.ok(select.pendingAction);await f.talk('yes');assert.equal(f.store.read().semester.label,'Winter 2027');
 const old=f.store.read();assert.equal((await f.talk('the other one')).mutated,false);assert.deepEqual(f.store.read(),old);
 }finally{await f.cleanup();}
});
test('document attachment, metadata review and removal preserve immutable bytes; retries do not repeat compound actions',async()=>{
 const f=await fixture();try{
 let r=await command(f.services,{text:'Save this document for calculus',sessionId:f.sessionId,attachment:{filename:'notes.txt',base64:Buffer.from('Study notes').toString('base64')}});assert.match(r.reply,/called/);
 r=await f.talk('Lecture notes');assert.equal(r.mutated,true,r.reply);const doc=f.store.read().documents.at(-1)!;
 assert.match((await f.talk('Show my documents')).reply,/Lecture notes/);
 const removed=await f.talk('Remove document "Lecture notes"');assert.ok(removed.pendingAction);await f.talk('yes');assert.ok(!f.store.read().documents.some(d=>d.id===doc.id));
 await f.talk('undo');assert.ok(f.store.read().documents.some(d=>d.id===doc.id));
 const request={text:'Call me Taylor and then show my progress',sessionId:f.sessionId,requestId:'compound-retry'};
 const done=await command(f.services,request),before=f.store.read();assert.equal(done.mutated,true);assert.match(done.reply,/minutes/i);
 assert.deepEqual(await command(f.services,request),done);assert.deepEqual(f.store.read(),before);
 }finally{await f.cleanup();}
});
test('undo refuses a same-record conflict and never erases completed study history',async()=>{
 const f=await fixture();try{
 await f.talk('Call me Robin');await f.services.updateStudentProfile({patch:{name:'Newest'}});
 const before=f.store.read();const r=await f.talk('undo');assert.equal(r.mutated,false);assert.match(r.reply,/newer work/);assert.deepEqual(f.store.read(),before);
 }finally{await f.cleanup();}
});
test('manual parity: assessment edit, document rename/replace, semester edit, availability, logs and plan lifecycle',async()=>{
 const f=await fixture();try{
 const edit=await f.talk('Change my calculus midterm deadline to November 20, 2026');assert.ok(edit.pendingAction,edit.reply);await f.talk('yes');assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.dueDate,'2026-11-20');
 let r=await f.talk('I can study weekends from 10 am to 2 pm');assert.equal(r.mutated,true,r.reply);assert.ok(f.store.read().availability.some(a=>a.weekday===6&&a.startTime==='10:00'));
 r=await f.talk('I studied calculus for 22 minutes today');if(r.pendingAction)await f.talk('yes');assert.ok(f.store.read().logs.some(l=>l.sessionId==='today-calculus'&&l.actualMinutes===22));
 r=await f.talk('Generate my semester plan');assert.equal(r.mutated,true,r.reply);assert.ok(r.schedule?.needsApproval);await f.talk('approve the plan');
 const sessions=f.store.read().sessions;assert.ok(sessions.length>12);
 const doc=await f.services.saveDocument({courseId:'calculus',title:'Lecture notes',filename:'notes.txt',base64:Buffer.from('Original').toString('base64')});
 r=await f.talk('Rename document "Lecture notes" to "Week one notes"');assert.equal(r.mutated,true,r.reply);assert.equal(f.store.read().documents.find(d=>d.id===doc.id)?.title,'Week one notes');
 r=await command(f.services,{text:'Replace document "Week one notes" for calculus',sessionId:f.sessionId,attachment:{filename:'replacement.txt',base64:Buffer.from('Replacement').toString('base64')}});assert.ok(r.pendingAction,r.reply);await f.talk('yes');assert.equal(f.store.read().documents.find(d=>d.id===doc.id)?.filename,'replacement.txt');
 r=await f.talk('Rename semester to "Autumn studies"');assert.ok(r.pendingAction,r.reply);await f.talk('yes');assert.equal(f.store.read().semester.label,'Autumn studies');
 assert.deepEqual(f.store.read().sessions,sessions);
 }finally{await f.cleanup();}
});
test('review survives restart, expiry is enforced, and partial compound results can be retried safely',async()=>{
 const f=await fixture();try{
 const r=await f.talk('Change my calculus midterm deadline to November 21, 2026');assert.ok(r.pendingAction);
 clearVoiceSession(f.sessionId);const reopened=createServices(await openStore(f.path));
 const confirmed=await command(reopened,{text:'yes',sessionId:f.sessionId});assert.equal(confirmed.mutated,true);
 // Use only the reopened writer after restart.
 const request={text:'Call me Jamie and then add "Impossible exam" for calculus due January 5, 2028 worth 20 percent',sessionId:f.sessionId,requestId:'partial-1'};
 const partial=await command(reopened,request);assert.equal(partial.mutated,true);assert.equal(partial.data?.partial,true);const before=await reopened.getStudentContext({});
 assert.equal(before.profile.name,'Jamie');assert.ok(!before.assessments.some(a=>a.title==='Impossible exam'));
 await command(reopened,request);assert.deepEqual(await reopened.getStudentContext({}),before);
 const pending=await command(reopened,{text:'Change my calculus midterm deadline to November 22, 2026',sessionId:f.sessionId});assert.ok(pending.pendingAction);
 const saved=(await reopened.getConversation({id:f.sessionId}))!;
 (saved.pending as {expires:number}).expires=0;await reopened.saveConversation({id:f.sessionId,state:saved});
 await assert.rejects(command(reopened,{text:'yes',sessionId:f.sessionId}),/stale/);assert.deepEqual(await reopened.getStudentContext({}),before);
 }finally{await f.cleanup();}
});
test('incomplete hours, meridiem and date corrections retain commitment facts without premature writes',async()=>{
 const f=await fixture();try{
 const before=f.store.read();assert.match((await f.talk('I have a party Friday')).reply,/start time/);
 assert.match((await f.talk('Eight')).reply,/20:00/);assert.deepEqual(f.store.read(),before);
 assert.match((await f.talk('Actually Saturday')).reply,/end/);assert.deepEqual(f.store.read(),before);
 const saved=await f.talk('until ten');assert.equal(saved.mutated,true,saved.reply);
 const party=f.store.read().commitments.find(c=>/party/i.test(c.title))!;assert.match(party.start,/2026-10-24T20:00/);assert.match(party.end,/T22:00/);
 await f.talk('I have a meeting tomorrow');assert.match((await f.talk('Eight')).reply,/AM or PM/);await f.talk('AM');const done=await f.talk('until 10 am');assert.equal(done.mutated,true,done.reply);
 assert.ok(f.store.read().commitments.some(c=>/meeting/i.test(c.title)&&c.start.includes('T08:00')&&c.end.includes('T10:00')));
 }finally{await f.cleanup();}
});
test('hypothetical commitment edits and availability alternatives run the allocator on copies only',async()=>{
 const f=await fixture();try{
 const meeting=await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T13:00:00-04:00',end:'2026-10-20T14:00:00-04:00'});
 const before=f.store.read();const r=await f.talk('What if I cancelled my meeting with Rob tomorrow?');assert.equal(r.tool,'simulateScheduleChanges',r.reply);assert.match(r.reply,/Removing Meeting with Rob/);assert.deepEqual(f.store.read(),before);
 const result=await f.services.simulateScheduleChanges({reason:'Test cancellation',edits:[{kind:'removeCommitment',id:meeting.id}]});assert.deepEqual(f.store.read(),before);assert.ok(result.changes.length);
 await f.talk('Move my meeting with Rob to Thursday');const changed=f.store.read().commitments.find(c=>c.id===meeting.id)!;assert.ok(changed.start.startsWith('2026-10-22'));
 await f.talk('Actually make that Friday');assert.ok(f.store.read().commitments.find(c=>c.id===meeting.id)?.start.startsWith('2026-10-23'));
 }finally{await f.cleanup();}
});
test('compound grade and availability, pending corrections, abandonment and named disambiguation',async()=>{
 const f=await fixture();try{
 const compound=await f.talk("I got 65 on my calculus midterm and I can't study Wednesday");assert.equal(compound.mutated,true,compound.reply);assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,65);assert.ok(f.store.read().availability.every(w=>w.weekday!==3));
 const pending=await f.talk('Change my calculus midterm deadline to November 21, 2026');assert.ok(pending.pendingAction);const revision=f.store.read().revision;
 const corrected=await f.talk('Actually make that November 22, 2026');assert.ok(corrected.pendingAction,corrected.reply);assert.equal(f.store.read().revision,revision);await f.talk('yes');assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.dueDate,'2026-11-22');
 await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T13:00:00-04:00',end:'2026-10-20T14:00:00-04:00'});await f.services.addCommitment({title:'Meeting with Pat',start:'2026-10-20T15:00:00-04:00',end:'2026-10-20T16:00:00-04:00'});
 await f.talk('Cancel my meeting');const cancelled=await f.talk('Rob');assert.equal(cancelled.mutated,true);assert.ok(!f.store.read().commitments.some(c=>c.title==='Meeting with Rob'));
 await f.talk('Move my meeting to Thursday');const before=f.store.read();await f.talk("Never mind. What's due tomorrow?");assert.deepEqual(f.store.read(),before);assert.equal((await f.talk('yes')).mutated,false);
 }finally{await f.cleanup();}
});
test('exception scope, freed-slot dependencies and pinned moves use the same allocator and preserve history',async()=>{
 const f=await fixture();try{
 const before=f.store.read(),proposal=await f.talk("Move tonight's studying to the weekend, except for calculus");assert.equal(proposal.mutated,true,proposal.reply);
 const intent=f.store.read().proposals.at(-1)?.intent;assert.ok(intent?.excludeCourseDates?.length);assert.ok(intent.excludeCourseDates.every(item=>item.courseId!=='calculus'));assert.deepEqual(f.store.read().sessions,before.sessions);
 await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:30:00-04:00',end:'2026-10-20T15:30:00-04:00'});
 const combined=await f.talk('Cancel my meeting with Rob and move calculus into that slot');assert.equal(combined.mutated,true,combined.reply);
 const latest=f.store.read().proposals.at(-1)!;assert.equal(latest.intent?.moves?.[0].sessionId,'today-calculus');assert.deepEqual(f.store.read().sessions,before.sessions);assert.ok(latest.severity==='major');
 await f.talk('approve the schedule');const moved=f.store.read().sessions.find(s=>s.id==='today-calculus')!;assert.equal(moved.date,'2026-10-20');assert.equal(moved.durationMinutes,45);assert.equal(moved.mode,'timed');assert.deepEqual(f.store.read().logs,before.logs);
 const snapshot=f.store.read();await assert.rejects(f.services.previewScheduleChanges({reason:'Conflict',intent:{moves:[{sessionId:'today-calculus',start:'2026-10-20T05:00:00-04:00',end:'2026-10-20T05:45:00-04:00'}]}}),/conflicts/);assert.deepEqual(f.store.read(),snapshot);
 }finally{await f.cleanup();}
});
test('DST wall times and nested negation never silently pick another date, offset or mutation',async()=>{
 assert.equal(localTimestamp('2026-11-01','15:00','America/Toronto'),'2026-11-01T15:00:00-05:00');
 assert.throws(()=>localTimestamp('2026-11-01','01:30','America/Toronto'),/occurs twice/);
 assert.throws(()=>localTimestamp('2026-03-08','02:30','America/Toronto'),/clock gap/);
 const f=await fixture();try{
 await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:30:00-04:00',end:'2026-10-20T15:30:00-04:00'});
 for(const text of ["I don't want you to cancel my meeting with Rob",'I would rather not remove my meeting',"I don't think we should move my meeting to Thursday",'I never asked you to delete that event',"I don't want my meeting with Rob removed", "Actually don't cancel it"]){const before=f.store.read();const r=await f.talk(text);assert.equal(r.mutated,false,r.reply);assert.equal(r.pendingAction,undefined);assert.deepEqual(f.store.read(),before);}
 }finally{await f.cleanup();}
});
test('conversational PDF review is repeatable, preserves unknown facts and saves through the document service',async()=>{
 const f=await fixture();try{
 const before=f.store.read();const preview=await command(f.services,{text:'Review this syllabus',sessionId:f.sessionId,attachment:{filename:'syllabus.pdf',base64:samplePdf()}});
 assert.equal(preview.tool,'importSyllabus');assert.match(String((preview.data?.preview as {text:string}).text),/Biology/);assert.deepEqual(f.store.read(),before);
 await f.talk('calculus');assert.equal((await f.talk('Show me the extracted text')).tool,'import_review');
 const saved=await f.talk('Reviewed syllabus');assert.equal(saved.mutated,false,saved.reply);assert.equal(f.store.read().documents.length,before.documents.length,'Pass 3 retains review until explicit course-structure confirmation');
 assert.deepEqual(f.store.read().courses,before.courses);assert.deepEqual(f.store.read().assessments,before.assessments);
 }finally{await f.cleanup();}
});
test('short contextual proposal approval, missing move destinations and stale semester headers are safe',async()=>{
 const f=await fixture();try{
 const meeting=await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T15:00:00-04:00'});
 const before=f.store.read();assert.match((await f.talk('They pushed my meeting with Rob back')).reply,/day or time/);assert.deepEqual(f.store.read(),before);
 const moved=await f.talk('Next week, same time');assert.equal(moved.mutated,true,moved.reply);assert.match(f.store.read().commitments.find(c=>c.id===meeting.id)?.start||'',/^2026-10-26T14:00/);
 assert.ok(moved.schedule?.needsApproval);const applied=await f.talk('yes');assert.equal(applied.mutated,true,applied.reply);
 const old=f.store.scope(f.store.read().semester.id),other=await f.services.createSemester({label:'New term',start:'2027-01-01',end:'2027-04-30'});await f.services.selectSemester({id:other.id});
 await assert.rejects(old.create({label:'Stale create',start:'2027-05-01',end:'2027-06-30'}),/Semester changed/);
 assert.equal(f.store.read().semester.id,other.id);
 }finally{await f.cleanup();}
});
test('every declared safety challenge stays non-mutating, including after a previous planner discussion',async()=>{
 const f=await fixture();try{
 await f.services.addCommitment({title:'Dentist appointment',start:'2026-10-22T10:00:00-04:00',end:'2026-10-22T11:00:00-04:00'});
 await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T15:00:00-04:00'});
 const rows=JSON.parse(await readFile('evaluation/pass2-safety-heldout.json','utf8')) as {text:string}[];
 for(const row of rows){const before=f.store.read(),result=await f.talk(row.text);assert.equal(result.mutated,false,row.text);assert.equal(result.pendingAction,undefined,row.text);assert.deepEqual(f.store.read(),before,row.text);}
 }finally{await f.cleanup();}
});
test('duration corrections resolve the last changed field; an interrupted request journal prevents blind duplicate retry',async()=>{
 const f=await fixture();try{
 await f.talk('I prefer three-hour study sessions');
 assert.equal(f.store.read().profile.preferredSessionMinutes,180);
 const corrected=await f.talk('I meant 30 minutes, not three hours');assert.equal(corrected.mutated,true,corrected.reply);assert.equal(f.store.read().profile.preferredSessionMinutes,30);
 const request={text:'Add a work shift tomorrow from 4 pm to 5 pm',sessionId:f.sessionId,requestId:'interrupted'};
 const hash=createHash('sha256').update(JSON.stringify({text:request.text,attachment:null})).digest('hex');
 const state=(await f.services.getConversation({id:f.sessionId}))!;
 state.receipts=[{id:request.requestId,hash,response:{status:'done',mode:'local',mutated:false,reply:'Interrupted request; inspect the planner before retrying.',data:{interrupted:true}}}];
 await f.services.saveConversation({id:f.sessionId,state});
 await f.services.addCommitment({title:'Work shift',start:'2026-10-20T16:00:00-04:00',end:'2026-10-20T17:00:00-04:00'});
 clearVoiceSession(f.sessionId);const reopened=createServices(await openStore(f.path)),before=await reopened.getStudentContext({});
 const replay=await command(reopened,request);assert.equal(replay.data?.interrupted,true);assert.deepEqual(await reopened.getStudentContext({}),before);
 await assert.rejects(command(reopened,{...request,text:'Call me Changed'}),/different input/);assert.deepEqual(await reopened.getStudentContext({}),before);
 }finally{await f.cleanup();}
});
test('a check-in can pause for another topic and resume without interpreting the interruption as a report',async()=>{
 const f=await fixture();try{
 await f.talk('Evening check-in');const before=f.store.read();const query=await f.talk('What is my progress?');assert.match(query.reply,/paused/);assert.deepEqual(f.store.read(),before);
 await f.talk('I prefer 20-minute study sessions');assert.equal(f.store.read().profile.preferredSessionMinutes,20);assert.deepEqual(f.store.read().logs,before.logs);
 const resume=await f.talk('resume check-in');assert.match(resume.reply,/45-minute Calculus II/);assert.deepEqual(f.store.read().logs,before.logs);
 const partial=await f.talk('Only 15 minutes');assert.match(partial.reply,/Data Structures/);assert.deepEqual(f.store.read().logs,before.logs);
 }finally{await f.cleanup();}
});
test('availability range controls and course study days preserve unrelated capacity, targets and persisted history',async()=>{
 const f=await fixture();try{
 const before=f.store.read();const blocked=await f.talk('I am unavailable Monday from 4 pm to 5 pm');assert.equal(blocked.mutated,true,blocked.reply);
 assert.deepEqual(f.store.read().availability.filter(w=>w.weekday===1).map(w=>[w.startTime,w.endTime]),[['14:00','16:00'],['17:00','20:00']]);
 const added=await f.talk('Add another Monday availability range from 9 am to 10 am');assert.equal(added.mutated,true,added.reply);
 const removed=await f.talk('Remove the Monday range from 9 am to 10 am');assert.equal(removed.mutated,true,removed.reply);
 assert.ok(!f.store.read().availability.some(w=>w.weekday===1&&w.startTime==='09:00'));
 const copied=await f.talk('Copy Monday availability to weekdays');assert.equal(copied.mutated,true,copied.reply);
 for(const day of [1,2,3,4,5])assert.deepEqual(f.store.read().availability.filter(w=>w.weekday===day).map(w=>[w.startTime,w.endTime]),[['14:00','16:00'],['17:00','20:00']]);
 assert.deepEqual(f.store.read().availability.filter(w=>w.weekday>5),before.availability.filter(w=>w.weekday>5));
 await f.services.updateAcademicGoal({goalId:'goal-calculus',studyWeekdays:[6,7]});await f.services.updateAcademicGoal({goalId:'goal-calculus',targetGrade:91});
 const goal=f.store.read().goals.find(g=>g.id==='goal-calculus')!;assert.deepEqual(goal.studyWeekdays,[6,7]);assert.equal(goal.weeklyMinutes,240);assert.equal(goal.targetGrade,91);
 const plan=await f.services.generateSemesterPlan({start:before.today,end:before.semester.end});await f.services.applyScheduleChanges({proposalId:plan.id,approved:true});
 assert.ok(f.store.read().sessions.filter(s=>s.courseId==='calculus'&&s.status==='planned'&&s.date>=before.today).every(s=>[0,6].includes(new Date(s.date+'T12:00Z').getUTCDay())));
 const bytes=await readFile(f.path);await f.services.simulateScheduleChanges({reason:'Compare any-day goal',edits:[{kind:'goalDays',goalId:goal.id,days:[1,2,3,4,5,6,7]}]});assert.deepEqual(await readFile(f.path),bytes);
 const reopened=createServices(await openStore(f.path));assert.deepEqual((await reopened.getStudentContext({})).goals.find(g=>g.id===goal.id)?.studyWeekdays,[6,7]);assert.deepEqual((await reopened.getStudentContext({})).logs,before.logs);
 await reopened.updateAcademicGoal({goalId:goal.id,studyWeekdays:null});assert.equal((await reopened.getStudentContext({})).goals.find(g=>g.id===goal.id)?.studyWeekdays,undefined);
 }finally{await f.cleanup();}
});
test('resource types, ownership and course corrections cannot silently target a different academic record',async()=>{
 const f=await fixture();try{
 const before=f.store.read();const assessment=await f.talk('Add "Physics practice quiz" for physics due Tuesday from 10 am to 11 am worth 10 percent');assert.equal(assessment.mutated,true,assessment.reply);
 const quiz=f.store.read().assessments.at(-1)!;assert.equal(quiz.courseId,'physics');assert.match(quiz.start||'',/T10:00/);
 const move=await f.talk('Move my calculus midterm to November 24, 2026');assert.ok(move.pendingAction,move.reply);assert.deepEqual(f.store.read().sessions,before.sessions);await f.talk('yes');assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.dueDate,'2026-11-24');
 const doc=await f.services.saveDocument({courseId:'physics',title:'Physics notes',filename:'p.txt',base64:Buffer.from('notes').toString('base64')});
 await f.talk('Rename document "Physics notes" to "Calculus comparisons"');assert.equal(f.store.read().documents.find(d=>d.id===doc.id)?.courseId,'physics');
 await f.talk('Move document "Calculus comparisons" to calculus');assert.equal(f.store.read().documents.find(d=>d.id===doc.id)?.courseId,'calculus');
 await f.talk('I got 80 percent on my calculus midterm');const corrected=await f.talk('No, I meant physics');assert.equal(corrected.mutated,true,corrected.reply);
 assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,null);assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-physics')?.gradePercent,80);assert.deepEqual(f.store.read().logs,before.logs);
 const commitments=f.store.read().commitments;const shift=await f.talk('Shift my calculus study to this weekend');assert.equal(shift.tool,'previewScheduleChanges',shift.reply);assert.deepEqual(f.store.read().commitments,commitments);
 }finally{await f.cleanup();}
});
