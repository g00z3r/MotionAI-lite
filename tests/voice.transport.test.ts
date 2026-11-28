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
  assert.equal((await client.listTools()).tools.length,15);
  const briefing=await call('get_daily_briefing');assert.match(briefing.briefing.text,/Alex/);
  // The VoiceOS interpreter is represented by explicit tool arguments here, not live agent verification.
  const pdfText='BT /F1 12 Tf 50 740 Td (Demo Biology BIO101. Fall 2026. Final exam November 20, 2026. Weight 100 percent.) Tj ET';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>','<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',`<< /Length ${pdfText.length} >>\nstream\n${pdfText}\nendstream`,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let pdf='%PDF-1.4\n';const offsets=[0];objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=`${i+1} 0 obj\n${obj}\nendobj\n`;});const xref=pdf.length;pdf+=`xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  const bridge=async(path:string,input:unknown,status=200)=>{const r=await fetch(`${base}/api/voice/syllabus/${path}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});assert.equal(r.status,status);return (await r.json()).data;};
  const upload={filename:'demo.pdf',pdfBase64:Buffer.from(pdf).toString('base64'),semesterId:before.semester.id};
  await bridge('upload',{...upload,pdfBase64:Buffer.from('not a PDF').toString('base64')},400);
  const pending=await bridge('upload',upload);
  const readPdf=await call('read_pending_syllabus',{draftId:pending.draftId});assert.match(readPdf.text,/Demo Biology/);
  await bridge('status',{draftId:pending.draftId,semesterId:'other-semester'},400);
  const interpreted={courseName:'Demo Biology',courseCode:'BIO101',assessments:[{title:'Final exam',dueDate:'2026-11-20',weightPercent:100}],warnings:[]};
  await bridge('review',{draftId:pending.draftId,semesterId:before.semester.id,draft:{...interpreted,assessments:[{title:'Bad date',dueDate:'2026-02-30',weightPercent:100}]}},400);
  await call('stage_syllabus_review',{draftId:pending.draftId,draft:interpreted});
  const staged=await bridge('status',{draftId:pending.draftId,semesterId:before.semester.id});assert.equal(staged.result.draft.courseCode,'BIO101');
  assert.deepEqual(await context(),before,'PDF preparation and VoiceOS interpretation never save academic records before user confirmation');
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
  const remote=new Client({name:'motion-url-test',version:'1'});clients.push(remote);await remote.connect(new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3012/mcp')));assert.equal((await remote.listTools()).tools.length,15);const read=await remote.callTool({name:'planner_overview',arguments:{}});assert.equal(read.isError,undefined);
 }finally{for(const c of clients)await c.close().catch(()=>{});api.kill();http?.kill();await new Promise(r=>setTimeout(r,400));await rm(dir,{recursive:true,force:true});}
});
