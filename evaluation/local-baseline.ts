import {readFile,writeFile} from 'node:fs/promises';
import {performance} from 'node:perf_hooks';
import {createSeed} from '../server/core/seed';
import {routeLocally} from '../server/features/accountability/conversation/interpret';
const corpus=JSON.parse(await readFile('evaluation/corpus.json','utf8'));
const ctx=createSeed();const start=performance.now();
const rows=corpus.heldOut.map(([text,expected]:[string,string])=>{try{const result=routeLocally(ctx,text,{semesterId:ctx.semester.id,messages:[]});return {text,expected,result};}catch(e){return {text,expected,error:String(e)}}});
await writeFile('evaluation/local-baseline.json',JSON.stringify({ms:performance.now()-start,rows},null,2));
console.log('Recorded real local router outputs for',rows.length,'diagnostic phrases; no services invoked.');
