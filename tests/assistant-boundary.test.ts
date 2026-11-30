import { test } from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand} from '../server/features/accountability/assistant';
import {getSession} from '../server/features/accountability/conversation/state';

import {samplePdf} from './pdf-fixture';
test('local PDF preview, confirmed records, documents and schedule survive restart without inferred fields',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-local-pdf-'));
 try{
 const path=join(dir,'db.json'),store=await openStore(path),services=createServices(store),before=store.read();
 const result=await services.importSyllabus({filename:'local.pdf',pdfBase64:samplePdf()});
 assert.match(result.text,/Biology BIO101/);assert.equal(result.source,'local');assert.equal(result.draft?.courseName,null);assert.deepEqual(result.assessments,[]);assert.deepEqual(store.read(),before);
 const course=await services.saveCourse({name:'Biology',code:'BIO101',color:'#123456',difficulty:3,confidence:3,targetGrade:85});
 await services.saveAssessment({courseId:course.id,title:'Reviewed assignment',dueDate:'2026-11-20',weightPercent:20});
 const doc=await services.saveDocument({courseId:course.id,title:'Syllabus',filename:'local.pdf',base64:samplePdf()});
 const proposal=await services.generateSemesterPlan({start:before.today,end:before.semester.end});await services.applyScheduleChanges({proposalId:proposal.id,approved:true});
 assert.deepEqual((await openStore(path)).read(),JSON.parse(JSON.stringify(store.read())));assert.ok(store.read().documents.some(d=>d.id===doc.id));assert.deepEqual(store.read().logs,before.logs);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('confirmation boundary rejects tampering, replay, invalid nested values, expiry and changed revisions',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-boundary-'));
 try{
 const store=await openStore(join(dir,'db.json')),services=createServices(store),sid=crypto.randomUUID();
 const prompt=await handleVoiceCommand(services,{text:'Review before saving: I got 70 percent on my calculus midterm',sessionId:sid});assert.ok(prompt.pendingAction);
 const action=prompt.pendingAction!,before=store.read();
 await assert.rejects(handleVoiceCommand(services,{confirm:{tool:action.tool,args:{...action.args,gradePercent:101}},sessionId:sid}),/expired|changed/);assert.deepEqual(store.read(),before);
 await handleVoiceCommand(services,{confirm:{tool:action.tool,args:action.args},sessionId:sid});
 const saved=store.read();await assert.rejects(handleVoiceCommand(services,{confirm:{tool:action.tool,args:action.args},sessionId:sid}),/expired|changed/);assert.deepEqual(store.read(),saved);
 const args={date:saved.today,confidence:{},note:'Invalid report',reports:[{sessionId:'today-cs',actualMinutes:-1,status:'completed'}]};
 const session=getSession(sid,saved.semester.id);session.pending={action:{tool:'submit_check_in',title:'Review',summary:'Review',args},revision:saved.revision,expires:Date.now()+10000};
 await services.saveConversation({id:sid,state:session as unknown as Record<string,unknown>});
 await assert.rejects(handleVoiceCommand(services,{confirm:{tool:'submit_check_in',args},sessionId:sid}));assert.deepEqual(store.read(),saved);
 for(const invalid of ['expired','revision']){
 session.pending={action,revision:saved.revision-(invalid==='revision'?1:0),expires:invalid==='expired'?0:Date.now()+10000};
 await services.saveConversation({id:sid,state:session as unknown as Record<string,unknown>});
 await assert.rejects(handleVoiceCommand(services,{confirm:{tool:action.tool,args:action.args},sessionId:sid}),/expired|changed/);assert.deepEqual(store.read(),saved);
 }
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('concurrent confirmations execute once; uncertainty, hypotheticals and negative corrections never write',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-concurrent-'));
 try{
 const store=await openStore(join(dir,'db.json')),services=createServices(store),sid=crypto.randomUUID();
 const prompt=await handleVoiceCommand(services,{text:'Review before saving: I have work tomorrow from 2 pm to 6 pm',sessionId:sid});const action=prompt.pendingAction!;assert.ok(action);
 const results=await Promise.allSettled([1,2].map(()=>handleVoiceCommand(services,{confirm:{tool:action.tool,args:action.args},sessionId:sid})));
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(store.read().commitments.filter(c=>c.title.toLowerCase().includes('work')).length,1);
 for(const text of ["Actually don't cancel it.",'What if I move calculus tomorrow?','I might have work tomorrow.','Maybe delete my meeting', 'My meeting with Rob on Tuesday is cancelled.']){
 const before=store.read();const response=await handleVoiceCommand(services,{text,sessionId:sid});assert.equal(response.mutated,false);assert.equal(response.pendingAction,undefined);assert.deepEqual(store.read(),before);
 }
 const prompt2=await handleVoiceCommand(services,{text:'Review before saving: I got 60 percent on my calculus midterm',sessionId:sid});
 const term=await services.createSemester({label:'Winter',start:'2027-01-01',end:'2027-04-30'});await services.selectSemester({id:term.id});const before=store.read();
 await assert.rejects(handleVoiceCommand(services,{confirm:{tool:prompt2.pendingAction!.tool,args:prompt2.pendingAction!.args},sessionId:sid}),/expired|changed/);assert.deepEqual(store.read(),before);
 }finally{await rm(dir,{recursive:true,force:true});}
});

