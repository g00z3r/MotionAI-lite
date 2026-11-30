import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
import {handleVoiceCommand} from '../server/features/accountability/assistant';
const cases=JSON.parse(await readFile('evaluation/behavior.json','utf8')) as {text:string;tool?:string;noWrite?:boolean}[];
for(const scenario of cases)test(`language behavior: ${scenario.text}`,async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-language-'));
 try{
 const store=await openStore(join(dir,'db.json')),services=createServices(store),before=store.read(),sessionId=crypto.randomUUID();
 const result=await handleVoiceCommand(services,{text:scenario.text,sessionId});
 if(scenario.noWrite){assert.equal(result.mutated,false);assert.equal(result.pendingAction,undefined);assert.deepEqual(store.read(),before);}
 else {assert.equal(result.tool,scenario.tool==='record_grade'?'recordGrade':scenario.tool);if(result.pendingAction){assert.deepEqual(store.read(),before);const done=await handleVoiceCommand(services,{confirm:{tool:result.pendingAction.tool,args:result.pendingAction.args},sessionId});assert.equal(done.mutated,true);assert.ok(store.read().revision>before.revision);}else if(result.mutated){assert.ok(store.read().revision>before.revision);}else{assert.deepEqual(store.read(),before);}}
 }finally{await rm(dir,{recursive:true,force:true});}
});
