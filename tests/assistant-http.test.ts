import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';

test('built app and single assistant HTTP boundary use isolated state, validate actions and preserve history',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'motion-http-'));
 const socket=createServer();await new Promise<void>(r=>socket.listen(0,'127.0.0.1',r));const port=(socket.address() as {port:number}).port;await new Promise<void>(r=>socket.close(()=>r()));
 const api=spawn(process.execPath,['--import','tsx','server/index.ts'],{cwd:resolve('.'),env:{...process.env,PORT:String(port),DB_PATH:join(dir,'db.json'),UPLOAD_DIR:join(dir,'uploads')},stdio:'pipe',windowsHide:true});
 let startup='';api.stdout.on('data',data=>startup+=String(data));api.stderr.on('data',data=>startup+=String(data));
 try{
 const base=`http://127.0.0.1:${port}`;let ready=false;for(let i=0;i<300;i++){try{if((await fetch(base+'/api/health')).ok){ready=true;break}}catch{}if(api.exitCode!==null)break;await new Promise(r=>setTimeout(r,100));}assert.ok(ready,`API startup/loopback failed: ${startup}`);assert.match(await (await fetch(base)).text(),/root/);
 const call=async(path:string,body:unknown,expected=200)=>{const response=await fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json();assert.equal(response.status,expected,JSON.stringify(result));return result.data;};
 const before=await call('/api/services/getStudentContext',{});const sid=crypto.randomUUID();
 const prompt=await call('/api/voice/command',{text:'Review before saving: I got 65 percent on my calculus midterm',sessionId:sid});assert.equal(prompt.pendingAction.tool,'record_grade');
 await call('/api/voice/command',{confirm:{tool:prompt.pendingAction.tool,args:{...prompt.pendingAction.args,gradePercent:-20}},sessionId:sid},400);
 const done=await call('/api/voice/command',{confirm:{tool:prompt.pendingAction.tool,args:prompt.pendingAction.args},sessionId:sid});assert.equal(done.mutated,true);
 await call('/api/voice/command',{confirm:{tool:prompt.pendingAction.tool,args:prompt.pendingAction.args},sessionId:sid},400);
 await call('/api/voice/command',{confirm:{tool:'approve_schedule_change',args:{proposalId:done.schedule.proposalId}},sessionId:sid});
 const after=await call('/api/services/getStudentContext',{});assert.deepEqual(after.logs,before.logs);assert.equal(after.assessments.find((a:{id:string})=>a.id==='midterm-calculus').gradePercent,65);assert.ok(after.sessions.length>before.sessions.length);
 await call('/api/voice/command',{text:'Show my schedule',semesterId:'stale'},400);
 }finally{api.kill();await new Promise<void>(r=>api.once('exit',()=>r()));await rm(dir,{recursive:true,force:true});}
});
