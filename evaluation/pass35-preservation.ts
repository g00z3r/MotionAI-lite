import assert from 'node:assert/strict';
import {readFile,writeFile,mkdtemp,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../server/core/store';
import {createServices} from '../server/core/services';
const source=await readFile('data/db.json');
const original=JSON.parse(source.toString()),directory=await mkdtemp(join(tmpdir(),'motion-preservation-'));
try{
 const copy=join(directory,'db.json');await writeFile(copy,source);
 const services=createServices(await openStore(copy));
 const active=original.version===2?original.terms[original.activeId]:original;
 const context=await services.getStudentContext({});
 for(const key of ['courses','assessments','goals','commitments','sessions','logs','documents']){
  const old=active[key]||[],current=context[key as keyof typeof context];
  if(key==='assessments')for(const record of old){const saved=(current as {id:string}[]).find(x=>x.id===record.id);assert.ok(saved);for(const [field,value]of Object.entries(record))assert.deepEqual((saved as Record<string,unknown>)[field],value);}
  else assert.deepEqual(current,old,`${key} preservation`);
 }
 assert.equal((await services.listSemesters({})).length,original.version===2?Object.keys(original.terms).length:1);
 assert.deepEqual(await readFile('data/db.json'),source);
 const report={sourceSha256:createHash('sha256').update(source).digest('hex'),verifiedOnCopy:true,originalBytesUnchanged:true,semesters:(await services.listSemesters({})).length,courses:context.courses.length,sessions:context.sessions.length,logs:context.logs.length,documents:context.documents.length};
 await writeFile('data/pass35-preservation-results.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}finally{await rm(directory,{recursive:true,force:true});}
