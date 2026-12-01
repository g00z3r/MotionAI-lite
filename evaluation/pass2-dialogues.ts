import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand,clearVoiceSession} from '../server/features/accountability/assistant';
const cases=JSON.parse(await readFile('evaluation/pass2-dialogues.json','utf8')) as {name:string;turns:string[];expect:string;restartAfter?:number;goal?:boolean}[];
const rows=[];
for(const row of cases.filter(c=>!process.env.DIALOGUE_FILTER||c.name.includes(process.env.DIALOGUE_FILTER))){
 const dir=await mkdtemp(join(tmpdir(),'motion-dialogue2-'));
 try{
  const path=join(dir,'db.json');let services=createServices(await openStore(path));const sessionId=crypto.randomUUID();
  const rob=await services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T15:00:00-04:00'});
  await services.addCommitment({title:'Meeting with Pat',start:'2026-10-20T16:00:00-04:00',end:'2026-10-20T17:00:00-04:00'});
  if(row.goal)await services.updateAcademicGoal({goalId:'goal-calculus',targetGrade:85,weeklyMinutes:300});
  const before=await services.getStudentContext({}),turns=[];let error;
  try{
   for(let i=0;i<row.turns.length;i++){
    const result=await handleVoiceCommand(services,{text:row.turns[i],sessionId});turns.push({text:row.turns[i],tool:result.tool,reply:result.reply,mutated:result.mutated,decision:(result.data?.understanding as {decision?:string})?.decision});
    if(row.restartAfter===i){clearVoiceSession(sessionId);services=createServices(await openStore(path));}
   }
   const after=await services.getStudentContext({});
   assert.deepEqual(after.logs.slice(0,before.logs.length),before.logs);
   if(row.expect==='restored'){assert.deepEqual(after.commitments,before.commitments);assert.deepEqual(after.assessments,before.assessments);assert.deepEqual(after.availability,before.availability);assert.deepEqual(after.sessions,before.sessions);}
   if(row.expect==='party'){const party=after.commitments.find(c=>/party/i.test(c.title));assert.ok(party?.start.startsWith('2026-10-24T20:00'));assert.ok(party?.end.includes('T22:00'));}
   if(row.expect==='weekends'){assert.deepEqual(after.availability,before.availability);assert.deepEqual(after.goals.find(g=>g.courseId==='calculus')?.studyWeekdays,[6,7]);assert.equal(after.goals.find(g=>g.courseId==='calculus')?.weeklyMinutes,300);assert.equal(after.proposals.at(-1)?.status,'applied');}
   if(row.expect==='course')assert.ok(after.courses.some(c=>c.code==='SOC101'&&c.name==='Sociology'&&c.difficulty===3&&c.confidence===4&&c.targetGrade===86));
   if(row.expect==='reports'){assert.equal(after.logs.length,before.logs.length+2);assert.equal(after.logs.at(-2)?.actualMinutes,20);assert.equal(after.logs.at(-1)?.status,'missed');assert.equal(after.proposals.at(-1)?.status,'applied');assert.equal(turns.at(-1)?.tool,'get_daily_briefing');}
   if(row.expect==='deadline'){assert.equal(after.assessments.find(a=>a.id==='midterm-calculus')?.dueDate,'2026-11-22');assert.deepEqual(after.sessions,before.sessions);}
   if(row.expect==='simulation'){assert.deepEqual(after,before);assert.equal(turns.at(-1)?.tool,'simulateScheduleChanges');}
   if(row.expect==='moved'){assert.ok(after.commitments.find(c=>c.id===rob.id)?.start.startsWith('2026-10-26T14:00'));assert.equal(after.proposals.at(-1)?.status,'applied');}
  }catch(e){error=String(e);}
  rows.push({name:row.name,success:!error,error,turns});
  console.log(JSON.stringify({name:row.name,success:!error}));
 }finally{await rm(dir,{recursive:true,force:true});}
}
const report={evaluatedAt:new Date().toISOString(),scenarios:rows.length,successful:rows.filter(r=>r.success).length,turns:rows.reduce((n,r)=>n+r.turns.length,0),method:'Development acceptance dialogues; success requires the final domain result and protected history, not merely a clarification reply.',rows};
await writeFile(process.env.DIALOGUE_EVAL_OUTPUT||'evaluation/pass2-dialogue-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,rows:undefined},null,2));
