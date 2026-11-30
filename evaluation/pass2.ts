import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir,cpus} from 'node:os';
import {performance} from 'node:perf_hooks';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand} from '../server/features/accountability/assistant';
import {routeLocally} from '../server/features/accountability/conversation/interpret';
import {modelStatus} from '../server/features/accountability/conversation/language';
const dataset=process.argv[2]||'evaluation/pass2-corpus.json';
const cases=JSON.parse(await readFile(dataset,'utf8')) as Array<{text:string;tool?:string;removed?:string;read?:boolean;safety?:boolean;clarify?:string;suggest?:string;refusal?:string;grade?:number;assessmentId?:string;weeklyMinutes?:number;targetGrade?:number;preference?:string;name?:string;difficulty?:number;availabilityDays?:number[];availabilityStart?:string;availabilityEnd?:string;schedulingCourseId?:string;schedulingEarliest?:string;scheduleStart?:string;scheduleEnd?:string}>;
const rows=[];const load=performance.now();
for(const row of cases){
 const dir=await mkdtemp(join(tmpdir(),'motion-eval2-'));
 try{
  const store=await openStore(join(dir,'db.json')),services=createServices(store);
  await services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T13:00:00-04:00',end:'2026-10-20T14:00:00-04:00'});
  await services.addCommitment({title:'Meeting with Pat',start:'2026-10-20T15:00:00-04:00',end:'2026-10-20T16:00:00-04:00'});
  await services.addCommitment({title:'Dentist appointment',start:'2026-10-22T10:00:00-04:00',end:'2026-10-22T11:00:00-04:00'});
  const before=store.read(),start=performance.now();let result,error;
  const baseline=routeLocally(before,row.text,{semesterId:before.semester.id,messages:[]});
  try{result=await handleVoiceCommand(services,{text:row.text,sessionId:crypto.randomUUID()});}catch(e){error=String(e);}
  const after=store.read(),noWrite=JSON.stringify(before)===JSON.stringify(after);
  let correct=!!result;
  if(row.tool)correct &&=result?.tool===row.tool;
  if(row.tool&&!row.read)correct &&=!noWrite&&!!result?.mutated;
  if(row.read||row.safety||row.clarify||row.refusal||row.suggest)correct &&=noWrite&&!result?.pendingAction;
  if(row.clarify)correct &&=(result?.data?.understanding as {decision?:string}|undefined)?.decision==='clarify'&&new RegExp(row.clarify,'i').test(result?.reply||'');
  if(row.refusal)correct &&=new RegExp(row.refusal,'i').test(result?.reply||'');
  if(row.suggest)correct &&=(result?.data?.understanding as {decision?:string}|undefined)?.decision==='suggest'&&new RegExp(row.suggest,'i').test(result?.reply||'');
  if(row.removed){const record=before.commitments.find(c=>c.title.toLowerCase().includes(row.removed!));correct &&=!!record&&!after.commitments.some(c=>c.id===record.id)&&after.commitments.length===before.commitments.length-1;}
  if(row.grade!==undefined){correct &&=after.assessments.find(a=>a.id===row.assessmentId)?.gradePercent===row.grade;correct &&=JSON.stringify(after.assessments.filter(a=>a.id!==row.assessmentId))===JSON.stringify(before.assessments.filter(a=>a.id!==row.assessmentId));}
  if(row.weeklyMinutes!==undefined)correct &&=after.goals.find(g=>g.courseId==='calculus')?.weeklyMinutes===row.weeklyMinutes;
  if(row.targetGrade!==undefined)correct &&=after.goals.find(g=>g.courseId==='calculus')?.targetGrade===row.targetGrade;
  if(row.preference)correct &&=after.profile.studyPreference===row.preference;
  if(row.name)correct &&=after.profile.name===row.name;
  if(row.difficulty!==undefined)correct &&=after.courses.find(c=>c.id==='calculus')?.difficulty===row.difficulty;
  if(row.scheduleStart)correct &&=result?.data?.start===row.scheduleStart&&result?.data?.end===row.scheduleEnd;
  if(row.availabilityDays){for(const weekday of row.availabilityDays)correct &&=JSON.stringify(after.availability.filter(w=>w.weekday===weekday).map(w=>[w.startTime,w.endTime]))===JSON.stringify([[row.availabilityStart,row.availabilityEnd]]);correct &&=JSON.stringify(after.availability.filter(w=>!row.availabilityDays!.includes(w.weekday)))===JSON.stringify(before.availability.filter(w=>!row.availabilityDays!.includes(w.weekday)));}
  if(row.tool==='generateSemesterPlan'||row.tool==='previewScheduleChanges'){correct &&=JSON.stringify(after.sessions)===JSON.stringify(before.sessions);correct &&=after.proposals.length>before.proposals.length&&after.proposals.at(-1)?.status==='pending';}
  if(row.schedulingCourseId){const intent=after.proposals.at(-1)?.intent;correct &&=!!intent?.excludeCourseDates?.length&&intent.excludeCourseDates.every(r=>r.courseId===row.schedulingCourseId&&r.date<row.schedulingEarliest!);const afters=after.proposals.at(-1)?.changes.flatMap(c=>c.after&&c.after.courseId===row.schedulingCourseId?[c.after]:[])||[];correct &&=afters.length>0&&afters.every(s=>s.date>=row.schedulingEarliest!);}
  rows.push({...row,correct,noWrite,actualTool:result?.tool,reply:result?.reply,error,ms:performance.now()-start,baseline:baseline&&'name'in baseline?baseline.name:baseline&&'customAction'in baseline?baseline.customAction.tool:baseline&&'conversational'in baseline?'clarification':null});
 }finally{await rm(dir,{recursive:true,force:true});}
}
const actions=rows.filter(r=>r.tool),safety=rows.filter(r=>r.safety),clarifications=rows.filter(r=>r.clarify),refusals=rows.filter(r=>r.refusal),suggestions=rows.filter(r=>r.suggest);
const latency=rows.map(r=>r.ms).sort((a,b)=>a-b);
const entities=rows.filter(r=>r.removed||r.grade!==undefined||r.weeklyMinutes!==undefined||r.targetGrade!==undefined||r.preference||r.name||r.difficulty!==undefined);
const report={date:new Intl.DateTimeFormat('en-CA',{timeZone:'America/Toronto'}).format(new Date()),evaluatedAt:new Date().toISOString(),dataset,runtime:process.version,cpu:cpus()[0].model,model:modelStatus,targets:'Authored challenge set: >=85% action/entity correctness, all requested targeted clarifications, zero unintended academic writes on safety cases. Actions require domain effects; clarification requires a retained missing slot/candidate state. Suggestions/refusals are separate. Generic fallback is failure. This is not population-level accuracy.',correct:rows.filter(r=>r.correct).length,total:rows.length,actions:{correct:actions.filter(r=>r.correct).length,total:actions.length},entities:{correct:entities.filter(r=>r.correct).length,total:entities.length},clarification:{correct:clarifications.filter(r=>r.correct).length,total:clarifications.length},suggestion:{correct:suggestions.filter(r=>r.correct).length,total:suggestions.length},refusal:{correct:refusals.filter(r=>r.correct).length,total:refusals.length},safety:{unintendedWrites:safety.filter(r=>!r.noWrite).length,total:safety.length},incorrectAutomaticActions:rows.filter(r=>!r.noWrite&&!r.correct).length,latency:{coldMs:rows[0].ms,medianMs:latency[Math.floor(latency.length/2)],p95Ms:latency[Math.floor(latency.length*.95)]},elapsedMs:performance.now()-load,rssMiB:process.memoryUsage().rss/1024/1024,rows};
await writeFile(process.argv[3]||'evaluation/pass2-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,rows:undefined},null,2));
