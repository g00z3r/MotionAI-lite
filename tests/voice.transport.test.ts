import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

test('real stdio and Streamable HTTP MCP transports mutate the real engine through a single HTTP writer', {timeout:45000},async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-transport-'));const base='http://127.0.0.1:3011';
 const api=spawn(process.execPath,['--import','tsx','server/index.ts'],{cwd:resolve('.'),env:{...process.env,OPENAI_API_KEY:'',PORT:'3011',DB_PATH:join(dir,'db.json')},stdio:'pipe',windowsHide:true});
 let apiErrors='';api.stderr.on('data',v=>apiErrors+=v);let http:ReturnType<typeof spawn>|undefined;const clients:Client[]=[];
 try{
  let up=false;for(let i=0;i<60;i++){try{up=(await fetch(`${base}/api/health`)).ok;if(up)break;}catch{}await new Promise(r=>setTimeout(r,150));}assert.ok(up,apiErrors);
  const context=()=>fetch(`${base}/api/services/getStudentContext`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}).then(r=>r.json()).then(r=>r.data);
  const before=await context();
  const client=new Client({name:'motion-real-transport-test',version:'1'});clients.push(client);
  await client.connect(new StdioClientTransport({command:process.execPath,args:['--import','tsx',resolve('server/features/accountability/voiceos/server.ts')],env:{...process.env,MOTION_API_URL:base} as Record<string,string>,stderr:'pipe'}));
  const call=async(name:string,args:Record<string,unknown>={})=>{
   const changesAcademic=['record_grade','update_confidence','set_availability'].includes(name)||(name==='evening_check_in'&&!!args.reports);
   const count=changesAcademic?(await context()).proposals.length:0;
   const r=await client.callTool({name,arguments:args});assert.equal(r.isError,undefined,JSON.stringify(r));
   const data=JSON.parse((r.content as {text:string}[])[0].text);
   if(changesAcademic){const ctx=await context();assert.equal(ctx.proposals.length,count+1,`${name}: one proposal over real MCP/HTTP`);assert.equal(data.schedule.proposalId,ctx.proposals.at(-1).id);}
   return data;
  };
  assert.equal((await client.listTools()).tools.length,13);
  const briefing=await call('get_daily_briefing');assert.match(briefing.briefing.text,/Alex/);
  const grade=await call('record_grade',{course:'calc',assessment:'midterm',gradePercent:55});assert.equal((await context()).assessments.find((a:{id:string})=>a.id==='midterm-calculus').gradePercent,55);
  assert.equal(grade.schedule.needsApproval,true);assert.deepEqual((await context()).sessions,before.sessions,'major preview leaves calendar unchanged');await call('approve_schedule_change',{proposalId:grade.schedule.proposalId});assert.ok((await context()).sessions.length>12);
  const calendar=await call('get_schedule',{start:before.profile.semesterStart,end:before.profile.semesterEnd});assert.equal(calendar.sessions.length,(await context()).sessions.length,'calendar reads the applied real schedule');
  const confidence=await call('update_confidence',{course:'physics',confidence:2});assert.equal((await context()).courses.find((c:{id:string})=>c.id==='physics').confidence,2);assert.ok(confidence.schedule.proposalId);
  await call('set_availability',{days:'Wednesday',action:'clear'});assert.equal((await context()).availability.some((a:{weekday:number})=>a.weekday===3),false);
  const evening=await call('evening_check_in');const first=evening.sessions[0];assert.ok(first);
  const checked=await call('evening_check_in',{reports:[{course:first.course,sessionId:first.id,status:'completed',actualMinutes:20}]});assert.equal((await context()).logs.at(-1).actualMinutes,20);await call('approve_schedule_change',{proposalId:checked.schedule.proposalId});
  const after=await context();assert.deepEqual(after.logs.slice(0,before.logs.length),before.logs);assert.deepEqual(after.sessions.filter((s:{status:string})=>s.status==='completed'&&before.sessions.some((b:{id:string;status:string})=>b.status==='completed'&&b.id===(s as {id?:string}).id)),before.sessions.filter((s:{status:string})=>s.status==='completed'));
  http=spawn(process.execPath,['--import','tsx','server/features/accountability/voiceos/httpServer.ts'],{cwd:resolve('.'),env:{...process.env,MCP_PORT:'3012',MOTION_API_URL:base},stdio:'pipe'});
  let ready=false;for(let i=0;i<40;i++){try{await fetch('http://127.0.0.1:3012/mcp');ready=true;break;}catch{}await new Promise(r=>setTimeout(r,100));}assert.ok(ready);
  const remote=new Client({name:'motion-url-test',version:'1'});clients.push(remote);await remote.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3012/mcp')));assert.equal((await remote.listTools()).tools.length,13);const read=await remote.callTool({name:'planner_overview',arguments:{}});assert.equal(read.isError,undefined);
 }finally{for(const c of clients)await c.close().catch(()=>{});api.kill();http?.kill();await new Promise(r=>setTimeout(r,400));await rm(dir,{recursive:true,force:true});}
});
