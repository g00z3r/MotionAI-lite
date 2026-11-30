import {readFile,writeFile} from 'node:fs/promises';
import {cpus} from 'node:os';
import {createSeed} from '../server/core/seed';
import {understand,recordMatches,modelStatus} from '../server/features/accountability/conversation/language';
import {extractTimeRange,findMentionedCourse} from '../server/features/accountability/conversation/entities';
import {resolveCourse} from '../server/features/accountability/conversation/resolution';
const corpus=JSON.parse(await readFile('evaluation/pass2-components.json','utf8')) as {intents:[string,string][];dates:[string,string[]][];times:[string,string,string][];courses:[string,string][]};
const ctx=createSeed(),intents=[],dates=[],times=[],entities=[];
for(const [text,expected] of corpus.intents){const result=await understand(text,ctx);intents.push({text,expected,actual:result.intent,score:result.score,correct:expected===result.intent});}
for(const [text,expected] of corpus.dates){const actual=(await understand(text,ctx)).dates;dates.push({text,expected,actual,correct:JSON.stringify(actual)===JSON.stringify(expected)});}
for(const [text,start,end] of corpus.times){const actual=extractTimeRange(text);times.push({text,expected:{start,end},actual,correct:actual?.startTime===start&&actual.endTime===end});}
for(const [text,expected] of corpus.courses){let actual;try{const query=findMentionedCourse(ctx,text);actual=query?resolveCourse(ctx,query).id:recordMatches(text,ctx.courses,c=>[c.name,c.code,c.id])[0]?.id;}catch{}entities.push({text,expected,actual,correct:actual===expected});}
const count=(rows:{correct:boolean}[])=>({correct:rows.filter(r=>r.correct).length,total:rows.length});
const report={evaluatedAt:new Date().toISOString(),runtime:process.version,cpu:cpus()[0].model,model:modelStatus,intent:count(intents),dates:count(dates),times:count(times),entities:count(entities),rows:{intents,dates,times,entities}};
await writeFile('evaluation/pass2-component-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify({...report,rows:undefined},null,2));
