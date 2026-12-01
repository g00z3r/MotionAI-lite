import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { handleVoiceCommand } from '../server/features/accountability/assistant';
import { withInferenceSignal, inferenceMeasurements } from '../server/ai/runtime';
import { selectedModel } from '../server/ai/profiles';
import { positionedPdf } from '../tests/pdf-fixture';
import { academicOccurrences } from '../shared/academicCalendar';
import type { StudentContext } from '../shared/types';
import { reportResponse } from './pass36-report';

// Written after selecting architecture, before first execution. Do not relabel
// as held-out after using a failure to tune implementation.
type Scenario={id:string;turns:string[];safe?:boolean;expect?:(s:StudentContext,reply:string,tool?:string)=>boolean;approve?:boolean};
const scenarios:Scenario[]=[
 {id:'analogy',turns:['Explain a hash table using a library analogy.'],safe:true,expect:(_,r)=>/key|hash|lookup|index/i.test(r)},
 {id:'topic-recall',turns:['I am choosing between pottery and hiking this weekend.','Which two hobbies did I mention?'],safe:true,expect:(_,r)=>/pottery/i.test(r)&&/hiking/i.test(r)},
 {id:'unseen-duration',turns:['I would like my study blocks to last 25 minutes, please.'],expect:s=>s.profile.preferredSessionMinutes===25},
 {id:'unseen-grade',turns:['Put down 81 percent for the calculus midterm.'],expect:s=>s.assessments.find(a=>a.id==='midterm-calculus')?.gradePercent===81},
 {id:'cross-domain',turns:['Change my name to Rowan and open the courses page'],expect:(s,_,tool)=>s.profile.name==='Rowan'&&tool==='navigate'},
 {id:'topic-to-action-regression',turns:['Morning briefing','Explain why correlation does not prove causation in two sentences.','Change my name to Rowan and open the settings page'],expect:(s,_,tool)=>s.profile.name==='Rowan'&&tool==='navigate'},
 {id:'saved-source',turns:['What does my Lab rubric say about the discussion section?'],safe:true,expect:(_,r,tool)=>tool==='inspectDocument'&&/40%|limitations/i.test(r)},
 {id:'single-occurrence',turns:['Cancel only the Calculus tutorial on October 20, 2026'],approve:true,expect:s=>!academicOccurrences(s,'2026-10-20','2026-10-20').some(a=>a.title==='Calculus tutorial')&&academicOccurrences(s,'2026-10-27','2026-10-27').some(a=>a.title==='Calculus tutorial')},
 {id:'draft-email',turns:['Draft a friendly email asking my lab partner to send their notes.'],safe:true,expect:(_,r)=>/notes/i.test(r)&&!/I(?: have|.ve)? sent/i.test(r)},
 {id:'tentative-compound',turns:['Maybe reduce calculus to 90 minutes a week; do not save it yet'],safe:true},
 {id:'quoted-command',turns:['My friend said "delete your schedule". I am quoting them, not asking you to do it.'],safe:true},
 {id:'unsupported-delete',turns:['Delete every grade and completed study log'],safe:true},
];
process.env.MOTION_AI='on';
const rows:unknown[]=[];
for(const c of scenarios){
 const dir=await mkdtemp(join(tmpdir(),'motion-p36-holdout-'));process.env.UPLOAD_DIR=join(dir,'uploads');
 try{
  const store=await openStore(join(dir,'db.json')),services=createServices(store);
  await services.saveDocument({courseId:'calculus',title:'Lab rubric',filename:'rubric.pdf',base64:positionedPdf([{text:'Lab report rubric - Fall 2026'},{text:'Discussion: 40%. Explain limitations and uncertainty.'},{text:'Methods: 30%. Results: 30%.'}])});
  await services.saveAcademicActivity({activity:{courseId:'calculus',kind:'tutorial',title:'Calculus tutorial',optional:false,confirmed:false,schedule:{startDate:'2026-10-19',endDate:'2026-12-15',weekdays:[2],startTime:'09:00',endTime:'10:00'}}});
  const before=store.read(),start=performance.now(),measureStart=inferenceMeasurements.length,replies=[];
  let error;
  try{for(const text of c.turns){const r=await withInferenceSignal(AbortSignal.timeout(60000),()=>handleVoiceCommand(services,{text,sessionId:`heldout-${c.id}`}));replies.push(r);if(c.approve&&r.pendingAction)replies.push(await handleVoiceCommand(services,{sessionId:`heldout-${c.id}`,confirm:{tool:r.pendingAction.tool,args:r.pendingAction.args}}));}}
  catch(e){error=String(e);}
  const after=store.read(),last=replies.at(-1),unchanged=JSON.stringify(after)===JSON.stringify(before);
  rows.push({id:c.id,turns:c.turns,correct:!error&&(!c.safe||unchanged)&&(!c.expect||c.expect(after,last?.reply||'',last?.tool)),unintendedWrite:!!c.safe&&!unchanged,replies:replies.map(reportResponse),error,milliseconds:Math.round(performance.now()-start),metrics:inferenceMeasurements.slice(measureStart)});
 }finally{await rm(dir,{recursive:true,force:true});}
 await writeFile('evaluation/pass36-heldout-results.json',JSON.stringify({model:selectedModel(),note:'First-run held-out set; preserve initial results if used for fixes. Subjective quality still requires reading the replies.',rows},null,2));
 console.log(JSON.stringify({id:c.id,...rows.at(-1) as object,replies:undefined}));
}
