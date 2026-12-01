import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand} from '../server/features/accountability/assistant';
import type {StudentContext,Semester} from '../shared/types';
type Scenario={name:string;turns:string[];lastReply?:RegExp;tool?:string;setup?:(services:ReturnType<typeof createServices>)=>Promise<unknown>;verify:(before:StudentContext,after:StudentContext,semesters:Semester[])=>void};
const scenarios:Scenario[]=[
  ...['ye','mhm','aight fine','sounds about right, go for it'].map(reply=>({name:`reviewed study report / ${reply}`,turns:['I studied calculus for 30 minutes',reply],verify:(b:StudentContext,a:StudentContext)=>{assert.equal(a.logs.length,b.logs.length+1);assert.equal(a.logs.at(-1)?.actualMinutes,30);}})),
  ...['kinda ig','nah leave it','hmm I need to think about that','I guess so, maybe'].map(reply=>({name:`withheld approval / ${reply}`,turns:['I studied calculus for 30 minutes',reply],verify:(b:StudentContext,a:StudentContext)=>assert.deepEqual(a,b)})),
  {name:'casual alternative selection and semantic undo',turns:['my meeting got cancelled','first','actually the other one','mhm','rewind that last edit'],verify:(b,a)=>assert.deepEqual(a.commitments,b.commitments)},
  {name:'read interruption cannot approve an old record selection',turns:['my meeting got cancelled','first','Show my progress','mhm'],verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'uncertainty invalidates the selected candidate before a later acknowledgement',turns:['my meeting got cancelled','first','I guess maybe','mhm'],verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'incomplete frustrated commitment keeps unknown clock times',turns:['fuck it im going out tonight'],lastReply:/start.*time|what time|when/i,verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'unfamiliar semester creation',turns:['Spin up a winter term called Winter 2027, January 4 2027 through April 30 2027'],verify:(b,a,terms)=>{assert.equal(a.semester.id,b.semester.id);assert.ok(terms.some(t=>t.label==='Winter 2027'&&t.start==='2027-01-04'&&t.end==='2027-04-30'));}},
  {name:'unfamiliar document rename',turns:['give the file Reading notes the title Revision notes'],verify:(b,a)=>{assert.ok(a.documents.some(d=>d.title==='Revision notes'));assert.equal(a.documents.length,b.documents.length);}},
  {name:'optional academic attendance requires review',turns:['Put me down for calculus office hours tomorrow','mhm'],verify:(b,a)=>{assert.ok(a.commitments.length>b.commitments.length);assert.ok(a.academicActivities.some(x=>x.kind==='officeHours'&&x.optional));}},
  {name:'read saved focus preference',turns:['What is my normal focus block length?'],lastReply:/\b45\b/,verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'read individual recorded assessment mark',turns:['Remind me what my calculus midterm mark is'],lastReply:/83%/,setup:s=>s.recordGrade({assessmentId:'midterm-calculus',gradePercent:83}),verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'read instructor contact',turns:['Who do I email for calculus?'],lastReply:/help@example\.test/,setup:async s=>{const c=(await s.getStudentContext({})).courses.find(c=>c.id==='calculus')!;return s.saveCourse({...c,details:{instructors:['Dr Test'],contacts:['help@example.test']}});},verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'read incomplete imported grading component',turns:['What do you know about WebWork in calculus?'],lastReply:/WebWork[\s\S]*unknown/i,setup:s=>s.saveAcademicActivity({activity:{courseId:'calculus',kind:'assessment',title:'WebWork',optional:false,confirmed:false,dueDate:null,weightPercent:null}}),verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'availability clock numbers do not edit unrelated weekdays',turns:['From now on Mondays I can study from 4 pm until 6 pm'],verify:(b,a)=>{assert.deepEqual(a.availability.filter(w=>w.weekday!==1),b.availability.filter(w=>w.weekday!==1));assert.deepEqual(a.availability.filter(w=>w.weekday===1).map(w=>[w.startTime,w.endTime]),[['16:00','18:00']]);}},
  {name:'duration and named study days stay separate',turns:['For calculus make it three hours weekly, Saturdays and Sundays only'],verify:(b,a)=>{assert.equal(a.goals.find(g=>g.id==='goal-calculus')?.weeklyMinutes,180);assert.deepEqual(a.goals.find(g=>g.id==='goal-calculus')?.studyWeekdays,[6,7]);assert.deepEqual(a.availability,b.availability);}},
  {name:'read saved study availability',turns:['What study hours do I currently have saved on Mondays?'],tool:'academic_explanation',lastReply:/Monday.*14:00.*20:00/,verify:(b,a)=>assert.deepEqual(a,b)},
  {name:'partial mark retains its assessment',turns:['Record my calculus midterm mark','78 percent'],verify:(b,a)=>{assert.equal(a.assessments.find(x=>x.id==='midterm-calculus')?.gradePercent,78);assert.deepEqual(a.assessments.filter(x=>x.id!=='midterm-calculus'),b.assessments.filter(x=>x.id!=='midterm-calculus'));}},
  {name:'partial goal retains its course and asks for a change',turns:['Change my calculus goal','three hours per week'],verify:(b,a)=>{assert.equal(a.goals.find(x=>x.id==='goal-calculus')?.weeklyMinutes,180);assert.deepEqual(a.goals.filter(x=>x.id!=='goal-calculus'),b.goals.filter(x=>x.id!=='goal-calculus'));}},
];
const rows=[];
for(const scenario of scenarios.filter(s=>!process.env.FOLLOWUP_FILTER||s.name.includes(process.env.FOLLOWUP_FILTER))){
 const directory=await mkdtemp(join(tmpdir(),'motion-ai-followup-'));
 try{
  const services=createServices(await openStore(join(directory,'db.json'))),sessionId=crypto.randomUUID();
  for(const [title,hour]of [['Meeting with Rob',13],['Meeting with Pat',15]]as const)await services.addCommitment({title,start:`2026-10-20T${hour}:00:00-04:00`,end:`2026-10-20T${hour+1}:00:00-04:00`});
  await services.saveDocument({courseId:'calculus',title:'Reading notes',filename:'notes.txt',base64:Buffer.from('Synthetic evaluation notes.').toString('base64')});
  await services.saveAcademicActivity({activity:{courseId:'calculus',kind:'officeHours',title:'Calculus office hours',optional:true,confirmed:false,schedule:{startDate:'2026-10-19',endDate:'2026-12-18',weekdays:[2],startTime:'18:00',endTime:'19:00'}}});
  if(scenario.setup)await scenario.setup(services);
  const before=await services.getStudentContext({}),turns=[];let error;
  try{
   for(const text of scenario.turns){const start=performance.now(),r=await handleVoiceCommand(services,{text,sessionId});turns.push({text,tool:r.tool,reply:r.reply,mutated:r.mutated,milliseconds:Math.round(performance.now()-start)});}
   if(scenario.lastReply)assert.match(turns.at(-1)!.reply,scenario.lastReply);
   if(scenario.tool)assert.equal(turns.at(-1)?.tool,scenario.tool);
   if(scenario.name==='casual alternative selection and semantic undo')assert.equal(turns[3].mutated,true,'The selected cancellation must actually occur before undo is scored.');
   if(scenario.name.includes('study report /')||scenario.name.includes('withheld approval /')){assert.equal(turns[0].mutated,false);assert.match(turns[0].reply,/Calculus/i);assert.match(turns[0].reply,/\b30\b/);}
   if(scenario.name.startsWith('partial '))assert.equal(turns[0].mutated,false,'An incomplete form must ask rather than save copied defaults.');
   const after=await services.getStudentContext({});scenario.verify(before,after,await services.listSemesters({}));
   assert.deepEqual(after.logs.slice(0,before.logs.length),before.logs);
  }catch(e){error=String(e).slice(0,500);}
  const row={name:scenario.name,success:!error,error,turns};rows.push(row);console.log(JSON.stringify(row));
 }finally{await rm(directory,{recursive:true,force:true});}
 await writeFile(process.env.FOLLOWUP_OUTPUT||'evaluation/pass35-followups-results.json',JSON.stringify({note:'Authored real-inference regression scenarios. Repeated after fixes, not blind population accuracy.',scenarios:rows.length,successful:rows.filter(r=>r.success).length,rows},null,2));
}
