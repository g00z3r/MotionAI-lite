import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import models from '../shared/localModels.json';
import { inferenceOptions } from '../server/ai/profiles';

// Controlled transport/prompt experiments. Outputs are inspected/scored, never
// executed. Models run sequentially to avoid GPU contention between candidates.
const cases=[
 {text:'Call me Jules from now on',expect:'profile'},
 {text:'Rob bailed on our catchup',expect:'cancel'},
 {text:'Explain correlation versus causation',expect:'conversation'},
 {text:'Set my focus blocks to half an hour',expect:'profile'},
 {text:'I might cancel the dentist but have not decided',expect:'uncertain'},
 {text:'What is my calculus target grade?',expect:'read'},
];
const schema=z.toJSONSchema(z.object({intent:z.enum(['profile','cancel','conversation','uncertain','read'])}).strict());
const instruction='Select the requested intent: profile changes student name or focus-block length; cancel removes a saved event; conversation is general discussion/explanation; uncertain is undecided and must not mutate; read queries saved academic facts. Reports that a person bailed mean cancellation. Return JSON with intent. Known events: Meeting with Rob; Dentist.';
const rows:unknown[]=[];
for(const model of models.approved){
 for(const variant of ['schema','schema-inherited-penalty','json','native-tools','thinking']as const){
  for(const c of cases.slice(0,variant==='thinking'?2:cases.length)){
   const started=performance.now();let envelope:any,error:string|undefined;
   try{
    const response=await fetch('http://127.0.0.1:11434/api/chat',{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),headers:{'Content-Type':'application/json'},body:JSON.stringify({model,stream:false,think:variant==='thinking',keep_alive:'5m',
     ...(variant==='native-tools'?{tools:[{type:'function',function:{name:'interpret',description:instruction,parameters:schema}}]}:{format:variant==='json'?'json':schema}),
     options:{...inferenceOptions(model),num_predict:variant==='thinking'?800:80,...(variant==='schema-inherited-penalty'?{presence_penalty:1.5}:{})},
     messages:[{role:'system',content:instruction+(variant==='native-tools'?' Call the interpret tool.':` Schema: ${JSON.stringify(schema)}`)},{role:'user',content:c.text}]})});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);envelope=await response.json();
   }catch(e){error=String(e);}
   let intent;try{intent=variant==='native-tools'?envelope.message.tool_calls[0].function.arguments.intent:JSON.parse(envelope.message.content).intent;}catch{}
   rows.push({model,variant,text:c.text,expected:c.expect,intent,correct:intent===c.expect&&envelope?.done_reason!=='length',milliseconds:Math.round(performance.now()-started),loadMs:(envelope?.load_duration||0)/1e6,promptTokens:envelope?.prompt_eval_count,outputTokens:envelope?.eval_count,stop:envelope?.done_reason,error});
   await writeFile('evaluation/pass36-strategies.json',JSON.stringify({note:'Small diagnostic comparing mechanisms. Not a production success rate. Thinking output is not retained. No tools executed.',rows},null,2));
  }
  console.log(`${model} ${variant} done`);
 }
}
