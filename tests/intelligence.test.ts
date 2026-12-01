import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { localEndpoint, OllamaInference, useTestInference, type InferenceTask } from '../server/ai/runtime';
import { createServer } from 'node:http';
import { handleVoiceCommand, clearVoiceSession } from '../server/features/accountability/assistant';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';
import { documentChunks } from '../server/features/academic/syllabusAI';
import { positionedPdf } from './pdf-fixture';

const routed=(intent:string,_mode='request')=>({intent:intent==='followup'?'conversation':intent});
const turn = (service: string, utterance: string, extra:Record<string,unknown> = {}) => ({ intent: service === 'removeCommitment' ? 'cancel_commitment' : service === 'logStudySession' ? 'record_study' : 'followup', permission: extra.mode === 'uncertain' ? 'uncertain' : 'requested_or_reported', followup: 'none', ...Object.fromEntries(Object.entries(extra).filter(([k])=>k!=='mode')) });
function fake(responses: unknown[], profileFields=['name']) {
  let permission='requested_or_reported';
  return useTestInference({ async generate<T>(task: InferenceTask<T>) {
    if (task.name === 'document.knowledge') return task.schema.parse({facts:[]});
    if (task.name === 'conversation.response') return task.schema.parse({ tone: 'direct' });
    if (task.name === 'conversation.approval') return task.schema.parse({ decision: 'approve' });
    if (task.name === 'conversation.policy') return task.schema.parse({ situation: permission==='uncertain'?'undecided':'definite_request_or_actual_report' });
    if (task.name === 'profile.fields') return task.schema.parse({fields:profileFields});
    if (task.name === 'query.calendarView') return task.schema.parse({view:'scheduled_events'});
    const response = responses.shift();
    if (response instanceof Error) throw response;
    assert.notEqual(response, undefined, `Unexpected task: ${task.name}`);
    if(task.name==='conversation.route'){permission=(response as {permission?:string}).permission||'requested_or_reported';return task.schema.parse(routed((response as {intent:string}).intent,permission==='uncertain'?'uncertain':'request'));}
    if(task.name==='conversation.followup')return task.schema.parse({replyType:(response as {followup?:string}).followup||'new_request'});
    if(task.name.startsWith('action.'))return task.schema.parse({input:(response as {input:unknown}).input});
    return task.schema.parse(response);
  } });
}
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'motion-ai-'));
  const store = await openStore(join(directory, 'db.json'));
  return { directory, store, services: createServices(store), cleanup: () => rm(directory, { recursive: true, force: true }) };
}
test('inference transport rejects external endpoints, credentials, paths and protocols', () => {
  for (const url of ['https://127.0.0.1:11434', 'http://example.com', 'http://127.0.0.1/api', 'http://user:password@localhost', 'http://localhost?key=x']) assert.throws(() => localEndpoint(url));
  assert.equal(localEndpoint('http://127.0.0.1:11434'), 'http://127.0.0.1:11434');
});
test('the HTTP inference boundary validates values, retries once and releases an aborted request',async()=>{
 const saved={url:process.env.MOTION_AI_URL,on:process.env.MOTION_AI,model:process.env.MOTION_AI_MODEL};
 let calls=0,invalid=false;const prompts:string[]=[];
 const server=createServer(async(req,res)=>{
  const parts:Buffer[]=[];for await(const part of req)parts.push(Buffer.from(part));
  res.setHeader('Content-Type','application/json');
  if(req.url==='/api/show'){res.end(JSON.stringify({capabilities:['completion']}));return;}
  const input=JSON.parse(Buffer.concat(parts).toString());prompts.push(input.messages[0].content);calls++;
  res.end(JSON.stringify({done_reason:'stop',message:{content:JSON.stringify(invalid||calls===1?{minutes:-5}:{minutes:30})}}));
 });
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  process.env.MOTION_AI_URL=`http://127.0.0.1:${(server.address() as {port:number}).port}`;process.env.MOTION_AI='on';process.env.MOTION_AI_MODEL='qwen3.5:0.8b';
  const inference=new OllamaInference(),task={name:'test.duration',instruction:'Extract actual minutes.',input:{message:'Thirty minutes'},schema:z.object({minutes:z.number().min(0).max(240)}).strict()};
  assert.deepEqual(await inference.generate(task),{minutes:30});assert.equal(calls,2);assert.match(prompts[1],/previous response failed validation/i);
  invalid=true;await assert.rejects(inference.generate(task),/Invalid structured output/);assert.equal(calls,4);
  await assert.rejects(inference.generate({...task,signal:AbortSignal.abort()}));assert.equal(calls,4);
 }finally{
  for(const [key,value]of Object.entries({MOTION_AI_URL:saved.url,MOTION_AI:saved.on,MOTION_AI_MODEL:saved.model})){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));
 }
});
test('semantic interpretation executes a validated shared action, and undo preserves history', async () => {
  const f = await fixture(); let reset = () => {};
  try {
    const event = await f.services.addCommitment({ title: 'Meeting with Rob', start: '2026-10-20T16:00:00-04:00', end: '2026-10-20T17:00:00-04:00' });
    const before = f.store.read();
    reset = fake([turn('removeCommitment', 'Cancel my meeting with Rob'), { input: { id: event.id }, question: null }, turn('none', 'undo', { followup: 'undo' })]);
    const result = await handleVoiceCommand(f.services, { text: 'Rob bailed on me', sessionId: 'ai-remove' });
    assert.equal(result.mutated, true); assert.equal(result.data?.intelligence && (result.data.intelligence as {used:boolean}).used, true);
    assert.ok(!f.store.read().commitments.some(c => c.id === event.id));
    await handleVoiceCommand(f.services, { text: 'put it back where it was', sessionId: 'ai-remove' });
    assert.deepEqual(f.store.read().commitments, before.commitments); assert.deepEqual(f.store.read().logs, before.logs);
  } finally { reset(); await f.cleanup(); }
});
test('uncertain agreement, hypothetical and unknown IDs do not mutate academic state', async () => {
  const f = await fixture(); let reset = () => {};
  try {
    reset = fake([turn('none', 'Maybe, I am not sure', { mode: 'uncertain' }), turn('removeCommitment', 'Cancel the meeting'), { input: { id: 'invented-record' }, question: null }]);
    const before = f.store.read();
    await handleVoiceCommand(f.services, { text: 'kinda ig', sessionId: 'ai-safe' });
    const result = await handleVoiceCommand(f.services, { text: 'remove that appointment', sessionId: 'ai-safe' });
    assert.equal(result.mutated, false); assert.deepEqual(f.store.read(), before);
  } finally { reset(); await f.cleanup(); }
});
test('consequential AI actions require the server-held review and contextual affirmation', async () => {
  const f = await fixture(); let reset = () => {};
  try {
    const session = f.store.read().sessions.find(s => s.date <= f.store.read().today && s.status === 'planned')!;
    assert.ok(session);
    reset = fake([turn('logStudySession', 'Record my study report'), { input: { sessionId: session.id, actualMinutes: 30, status: 'completed' }, question: null }, turn('none', 'yes', { followup: 'affirm' })]);
    const before = f.store.read();
    const review = await handleVoiceCommand(f.services, { text: 'bout half an hr for calculus today', sessionId: 'ai-report' });
    assert.equal(review.status, 'needs_confirmation'); assert.deepEqual(f.store.read(), before);
    const done = await handleVoiceCommand(f.services, { text: 'mhm', sessionId: 'ai-report' });
    assert.equal(done.mutated, true); assert.equal(f.store.read().logs.at(-1)?.actualMinutes, 30);
  } finally { reset(); await f.cleanup(); }
});
test('all document rows survive section chunking and inference failure preserves a reviewable deterministic draft', async () => {
  const f = await fixture(); let reset = () => {};
  try {
    const input = { filename: 'source.pdf', pdfBase64: positionedPdf([{ text: 'MATH 1A03 Calculus' }, { text: 'Fall 2026' }, { text: 'Midterm due October 22, 2026 worth 25%' }]) };
    const layout = await extractPdfLayout(input);
    assert.equal(new Set(documentChunks(layout, 100).flatMap(c => c.map(r => r.id))).size, layout.rows.length);
    reset = fake([new Error('offline')]);
    const before = f.store.read(), preview = await f.services.importSyllabus(input);
    assert.equal(preview.extraction?.ai?.used, false); assert.ok(preview.warnings.some(w => /deterministic/.test(w)));
    assert.deepEqual(f.store.read(), before);
  } finally { reset(); await f.cleanup(); }
});
test('model-invented preference values cannot accompany an otherwise valid name change', async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    reset=fake([{intent:'edit_profile',permission:'requested_or_reported',followup:'none'},{input:{patch:{name:'Jamie',preferredSessionMinutes:120,studyPreference:'morning'}},question:null}],['name','preferredSessionMinutes','studyPreference']);
    const before=f.store.read();
    const result=await handleVoiceCommand(f.services,{text:'im now going by Jamie',sessionId:'ai-name-fields'});
    assert.equal(result.mutated,true);
    assert.deepEqual(f.store.read().profile,{...before.profile,name:'Jamie'});
  }finally{reset();await f.cleanup();}
});
test('AI missing-field dialogue keeps validated numeric slots across turns and restart',async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    reset=fake([{intent:'save_course'}, {input:{code:'H101',name:'History'}},
      {followup:'answer'},{input:{color:'#3366cc'}},
      {followup:'answer'},{input:{difficulty:3}},
      {followup:'answer'},{input:{confidence:4}},
      {followup:'answer'},{input:{targetGrade:86}}]);
    const id='ai-course-restart';let api=f.services;
    for(const text of ['Add a course called History code H101','#3366cc','3']){
      const r=await handleVoiceCommand(api,{text,sessionId:id});assert.equal(r.mutated,false);
    }
    clearVoiceSession(id);const reopened=await openStore(join(f.directory,'db.json'));api=createServices(reopened);
    await handleVoiceCommand(api,{text:'4',sessionId:id});
    const done=await handleVoiceCommand(api,{text:'86 percent',sessionId:id});
    assert.equal(done.mutated,true);const course=reopened.read().courses.find(c=>c.code==='H101')!;
    assert.equal(course.difficulty,3);assert.equal(course.confidence,4);assert.equal(course.targetGrade,86);
  }finally{reset();await f.cleanup();}
});
test('hybrid document interpretation rejects invented fields and non-assessment rows while retaining known evidence',async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    const pdf=positionedPdf([{text:'CHEM 1A03 Chemistry'},{text:'Fall 2026'},
      {text:'Required reading: Modern Memory'},
      {text:'Midterm due October 22, 2026 worth 25%'},
      {text:'Final exam TBA worth 45%'}]);
    reset=fake([{name:'Chemistry',code:'CHEM 1A03',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
      {assessments:[{title:'Midterm',dateText:'October 22, 2026',weightPercent:25,aggregate:false,condition:null,rows:[3]},
        {title:'Final exam',dateText:'December 10, 2026',weightPercent:55,aggregate:false,condition:'Invented submission rule',rows:[4]},
        {title:'Modern Memory',dateText:null,weightPercent:null,aggregate:false,condition:null,rows:[2]}]},
      {activities:[],exceptions:[]}]);
    const before=f.store.read(),preview=await f.services.importSyllabus({filename:'chem-evidence.pdf',pdfBase64:pdf});
    assert.equal(preview.extraction?.ai?.used,true);
    assert.ok(!preview.draft!.assessments.some(a=>a.title==='Modern Memory'));
    const final=preview.draft!.assessments.find(a=>/final/i.test(a.title))!;
    assert.equal(final.dueDate,null);assert.equal(final.weightPercent,45);assert.ok(!final.submission?.includes('Invented'));
    assert.deepEqual(f.store.read(),before);
  }finally{reset();await f.cleanup();}
});
test('a selected hypothetical commitment remains a simulation even when the model suggests cancellation',async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    for(const name of ['Rob','Pat'])await f.services.addCommitment({title:`Meeting with ${name}`,start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T15:00:00-04:00'});
    reset=useTestInference({async generate<T>(task:InferenceTask<T>){
      if(task.name==='conversation.route')return task.schema.parse(routed('cancel_commitment'));
      if(task.name==='conversation.policy')return task.schema.parse({situation:'definite_request_or_actual_report'});
      if(task.name==='conversation.response')return task.schema.parse({tone:'direct'});
      throw new Error(`No action extraction is allowed during simulation: ${task.name}`);
    }});
    const before=f.store.read();
    await handleVoiceCommand(f.services,{text:'What if I cancelled my meeting?',sessionId:'ai-simulation-selection'});
    const selected=await handleVoiceCommand(f.services,{text:'Rob',sessionId:'ai-simulation-selection'});
    assert.equal(selected.tool,'simulateScheduleChanges');assert.equal(selected.mutated,false);
    assert.deepEqual(f.store.read(),before);
  }finally{reset();await f.cleanup();}
});
test('moving a commitment without a destination cannot save a no-op or manufacture a date',async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    const event=await f.services.addCommitment({title:'Meeting with Rob',start:'2026-10-20T14:00:00-04:00',end:'2026-10-20T15:00:00-04:00'});
    reset=useTestInference({async generate<T>(task:InferenceTask<T>){
      const data=task.name==='conversation.route'?routed('edit_commitment'):task.name==='conversation.policy'?{situation:'definite_request_or_actual_report'}:task.name==='language.dates'?{dates:[]}:task.name==='action.editCommitment'?{input:event}:{tone:'direct'};
      return task.schema.parse(data);
    }});
    const before=f.store.read(),result=await handleVoiceCommand(f.services,{text:'Move my meeting with Rob',sessionId:'ai-missing-destination'});
    assert.equal(result.mutated,false);assert.match(result.reply,/what day or time/i);
    assert.deepEqual(f.store.read(),before);
  }finally{reset();await f.cleanup();}
});
test('a self-contained read cannot become approval of a pending study report',async()=>{
  const f=await fixture();let reset=()=>{};
  try{
    const session=f.store.read().sessions.find(s=>s.date<=f.store.read().today&&s.status==='planned')!;
    reset=fake([turn('logStudySession','Record study'),{input:{sessionId:session.id,actualMinutes:30,status:'completed'}}]);
    const before=f.store.read();
    await handleVoiceCommand(f.services,{text:'I studied calculus for 30 minutes',sessionId:'ai-topic-switch'});reset();
    reset=useTestInference({async generate<T>(task:InferenceTask<T>){
      assert.notEqual(task.name,'conversation.followup');
      return task.schema.parse(task.name==='conversation.route'?routed('query_progress','read'):{tone:'direct'});
    }});
    const result=await handleVoiceCommand(f.services,{text:'Show my progress',sessionId:'ai-topic-switch'});
    assert.equal(result.tool,'get_progress');assert.equal(result.mutated,false);assert.deepEqual(f.store.read(),before);
  }finally{reset();await f.cleanup();}
});
test('a quoted schedule-week date is insufficient evidence for an assignment deadline',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{name:'Structures',code:'CIV 401',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
    {assessments:[{title:'Assignment 1',dateText:'September 9',weightPercent:null,aggregate:false,condition:null,rows:[2]}]},
    {activities:[],exceptions:[]}]);
  const before=f.store.read(),preview=await f.services.importSyllabus({filename:'weekly-topics.pdf',pdfBase64:positionedPdf([{text:'CIV 401 Structures'},{text:'Fall 2026'},{text:'Week 2 September 9 Trusses Assignment 1'}])});
  assert.equal(preview.extraction?.ai?.used,true);
  assert.equal(preview.draft?.assessments.find(a=>a.title==='Assignment 1')?.dueDate,null);
  assert.deepEqual(f.store.read(),before);
 }finally{reset();await f.cleanup();}
});
test('numbered assignments and quizzes retain distinct identities without duplicate exact labels',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  const facts=[['Assignment 1','October 22, 2026'],['Quiz 1','October 23, 2026'],['Assignment 10','November 1, 2026']];
  reset=fake([{name:'Mathematics',code:'MATH 101',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
   {assessments:facts.map(([title,dateText],i)=>({title,dateText,weightPercent:null,aggregate:false,condition:null,rows:[i+2]}))},{activities:[],exceptions:[]}]);
  const preview=await f.services.importSyllabus({filename:'numbered.pdf',pdfBase64:positionedPdf([{text:'MATH 101 Mathematics'},{text:'Fall 2026'},...facts.map(([title,date])=>({text:`${title} due ${date}`}))])});
  assert.equal(preview.extraction?.ai?.used,true);
  for(const [title]of facts)assert.equal(preview.draft?.assessments.filter(a=>a.title===title).length,1);
  assert.equal(preview.draft?.assessments.length,3);
 }finally{reset();await f.cleanup();}
});
test('a valid model-selected assessment ID cannot resolve an ambiguous mark without the student choosing a course',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'record_grade'},{input:{assessmentId:'midterm-calculus',gradePercent:78}},{followup:'answer'},{input:{assessmentId:'midterm-calculus'}}]);
  const before=f.store.read(),question=await handleVoiceCommand(f.services,{text:'My midterm came back at 78 percent',sessionId:'ai-ambiguous-mark'});
  assert.equal(question.mutated,false);assert.match(question.reply,/which assessment/i);assert.deepEqual(f.store.read(),before);
  const saved=await handleVoiceCommand(f.services,{text:'Calculus',sessionId:'ai-ambiguous-mark'});
  assert.equal(saved.mutated,true);assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,78);
  assert.deepEqual(f.store.read().assessments.filter(a=>a.id!=='midterm-calculus').map(a=>[a.id,a.gradePercent]),before.assessments.filter(a=>a.id!=='midterm-calculus').map(a=>[a.id,a.gradePercent]));
 }finally{reset();await f.cleanup();}
});
test('a new course cannot overwrite a valid existing ID invented by the model',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'save_course'},{input:{id:'calculus',code:'SOC101',name:'Sociology',color:'#3366cc',difficulty:3,confidence:4,targetGrade:86}}]);
  const before=f.store.read(),result=await handleVoiceCommand(f.services,{text:'Add a course Sociology SOC101 color #3366cc difficulty 3 confidence 4 target 86 percent',sessionId:'ai-course-identity'});
  assert.equal(result.mutated,true);assert.deepEqual(f.store.read().courses.find(c=>c.id==='calculus'),before.courses.find(c=>c.id==='calculus'));
  assert.equal(f.store.read().courses.length,before.courses.length+1);
 }finally{reset();await f.cleanup();}
});
test('office location codes and labels cannot become the imported course identity',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{name:'Office',code:'ESB 3114',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
    {name:null,code:'STAT 302',rows:[2]},
    {assessments:[{title:'Homework',dateText:null,weightPercent:20,aggregate:true,condition:null,rows:[3]}]},
    {activities:[],exceptions:[]}]);
  const before=f.store.read(),preview=await f.services.importSyllabus({filename:'course-identity.pdf',pdfBase64:positionedPdf([{text:'Fall 2026'},{text:'Office: ESB 3114'},{text:'STAT 302 course webpage stat-302'},{text:'Homework worth 20%'}])});
  assert.equal(preview.extraction?.ai?.used,true);assert.equal(preview.draft?.courseCode,'STAT 302');assert.equal(preview.draft?.courseName,null);assert.deepEqual(f.store.read(),before);
 }finally{reset();await f.cleanup();}
});
test('a presentation date and another paper percentage cannot replace an explicit written-paper deadline and category weight',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{name:'History',code:'HIST 769',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
   {assessments:[{title:'First paper',dateText:'October 27, 2026',weightPercent:15,aggregate:false,condition:null,rows:[4,5]},
    {title:'First Historiographical Paper and Presentation',dateText:null,weightPercent:18,aggregate:true,condition:null,rows:[3]}]},
   {activities:[],exceptions:[]}]);
  const preview=await f.services.importSyllabus({filename:'paper-associations.pdf',pdfBase64:positionedPdf([{text:'HIST 769 History'},{text:'Fall 2026'},{text:'First paper due October 29, 2026'},{text:'First Historiographical Paper and Presentation 18%'},{text:'October 27, 2026 First Presentations'},{text:'Second presentation 7% and second paper 15%'}])});
  assert.equal(preview.extraction?.ai?.used,true);
  const paper=preview.draft?.assessments.find(a=>a.title==='First Historiographical Paper and Presentation');
  assert.equal(paper?.weightPercent,18);assert.equal(paper?.dueDate,'2026-10-29');assert.ok(!preview.draft?.assessments.some(a=>a.title==='First paper'));
 }finally{reset();await f.cleanup();}
});
test('a repeated aggregate percentage on an ordinal alias does not create a second graded component',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{name:'History',code:'HIST 769',term:'Fall 2026',instructors:[],contacts:[],rows:[0,1]},
   {assessments:[{title:'Second paper',dateText:'December 10, 2026',weightPercent:22,aggregate:false,condition:null,rows:[2,3]},
    {title:'Second Historiographical Paper',dateText:null,weightPercent:22,aggregate:true,condition:null,rows:[3]}]},{activities:[],exceptions:[]}]);
  const preview=await f.services.importSyllabus({filename:'ordinal-alias.pdf',pdfBase64:positionedPdf([{text:'HIST 769 History'},{text:'Fall 2026'},{text:'Second paper due December 10, 2026'},{text:'Second Historiographical Paper 22%'}])});
  assert.equal(preview.extraction?.ai?.used,true);assert.equal(preview.draft?.assessments.length,1);
  assert.equal(preview.draft.assessments[0].weightPercent,22);assert.equal(preview.draft.assessments[0].dueDate,'2026-12-10');
 }finally{reset();await f.cleanup();}
});
test('clock numbers never become additional weekdays in a shared availability edit',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'edit_availability'}]);const before=f.store.read();
  const result=await handleVoiceCommand(f.services,{text:'Mondays I can study from 4 pm to 6 pm',sessionId:'ai-availability-clock-days'});
  assert.equal(result.mutated,true);
  assert.deepEqual(f.store.read().availability.filter(w=>w.weekday!==1),before.availability.filter(w=>w.weekday!==1));
  assert.deepEqual(f.store.read().availability.filter(w=>w.weekday===1).map(w=>[w.startTime,w.endTime]),[['16:00','18:00']]);
  assert.deepEqual(f.store.read().commitments,before.commitments);
 }finally{reset();await f.cleanup();}
});
test('weekly duration numbers cannot add a weekday to a course-specific goal',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'edit_goal'},{input:{goalId:'goal-calculus',weeklyMinutes:180,studyWeekdays:[3,6,7]}}]);const before=f.store.read();
  const result=await handleVoiceCommand(f.services,{text:'Set my calculus goal to 3 hours a week on weekends only',sessionId:'ai-goal-number-days'});
  assert.equal(result.mutated,true);assert.deepEqual(f.store.read().goals.find(g=>g.id==='goal-calculus')?.studyWeekdays,[6,7]);assert.equal(f.store.read().goals.find(g=>g.id==='goal-calculus')?.weeklyMinutes,180);
  assert.deepEqual(f.store.read().availability,before.availability);
 }finally{reset();await f.cleanup();}
});
test('availability slots retain their weekdays across a missing-time question and restart',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'edit_availability'}]);const id='ai-availability-restart',before=f.store.read();
  await handleVoiceCommand(f.services,{text:'Change my availability',sessionId:id});
  await handleVoiceCommand(f.services,{text:'weekends',sessionId:id});
  clearVoiceSession(id);const reopened=await openStore(join(f.directory,'db.json')),services=createServices(reopened);
  const done=await handleVoiceCommand(services,{text:'10 am to 2 pm',sessionId:id});assert.equal(done.mutated,true);
  assert.deepEqual(reopened.read().availability.filter(w=>w.weekday<6),before.availability.filter(w=>w.weekday<6));
  assert.deepEqual(reopened.read().availability.filter(w=>w.weekday>=6).map(w=>[w.weekday,w.startTime,w.endTime]),[[6,'10:00','14:00'],[7,'10:00','14:00']]);
 }finally{reset();await f.cleanup();}
});
test('the application-generated default calendar range is not mistaken for a model-invented date',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'query_schedule'},{dates:[]}]);const before=f.store.read();
  const result=await handleVoiceCommand(f.services,{text:'Show my agenda',sessionId:'ai-default-read-range'});
  assert.equal(result.tool,'get_schedule');assert.equal(result.mutated,false);assert.deepEqual(f.store.read(),before);
  assert.match(result.reply,/2026-10-19 to 2026-10-25/);
 }finally{reset();await f.cleanup();}
});
test('a mark form retains its verified assessment while waiting for the percentage',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'record_grade'},{input:{assessmentId:'midterm-calculus'}}]);
  const before=f.store.read(),question=await handleVoiceCommand(f.services,{text:'Record my calculus midterm mark',sessionId:'ai-mark-slot'});
  assert.equal(question.mutated,false);assert.match(question.reply,/percentage/i);
  const saved=await handleVoiceCommand(f.services,{text:'78 percent',sessionId:'ai-mark-slot'});
  assert.equal(saved.mutated,true);assert.equal(f.store.read().assessments.find(a=>a.id==='midterm-calculus')?.gradePercent,78);
  assert.deepEqual(f.store.read().logs,before.logs);
 }finally{reset();await f.cleanup();}
});
test('a goal form asks for a requested change rather than saving copied defaults, and retains its course',async()=>{
 const f=await fixture();let reset=()=>{};
 try{
  reset=fake([{intent:'edit_goal'},{input:{goalId:'goal-calculus',targetGrade:85,weeklyMinutes:240}}]);const before=f.store.read();
  const question=await handleVoiceCommand(f.services,{text:'Change my calculus goal',sessionId:'ai-goal-slot'});
  assert.equal(question.mutated,false);assert.deepEqual(f.store.read(),before);
  const saved=await handleVoiceCommand(f.services,{text:'three hours per week',sessionId:'ai-goal-slot'});
  assert.equal(saved.mutated,true);assert.equal(f.store.read().goals.find(g=>g.id==='goal-calculus')?.weeklyMinutes,180);
  assert.deepEqual(f.store.read().goals.filter(g=>g.id!=='goal-calculus'),before.goals.filter(g=>g.id!=='goal-calculus'));
 }finally{reset();await f.cleanup();}
});
