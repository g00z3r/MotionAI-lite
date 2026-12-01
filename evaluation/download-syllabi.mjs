import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const sources=JSON.parse(await readFile('evaluation/syllabus-sources.json','utf8'));
sources.push(...JSON.parse(await readFile('evaluation/pass35-syllabus-sources.json','utf8')));
const recorded=JSON.parse(await readFile('evaluation/pass3-all-results.json','utf8')).results;
await mkdir('data/syllabus-corpus',{recursive:true});
const selected=process.env.SYLLABUS_SOURCES?.split(',');
for(const source of sources.filter(s=>!selected||selected.includes(s.id))){
 try{
 const path=`data/syllabus-corpus/${source.id}.pdf`;
 const response=await fetch(source.url,{signal:AbortSignal.timeout(45000)});
 if(!response.ok)throw new Error(`${source.id}: HTTP ${response.status}; download the public source manually if its host blocks automated access.`);
 const bytes=Buffer.from(await response.arrayBuffer()),expected=source.sha256||recorded.find(r=>r.id===source.id)?.sha256;
 if(bytes.subarray(0,5).toString()!=='%PDF-'||bytes.length>10*1024*1024)throw new Error(`${source.id}: unexpected source format/size.`);
 if(expected&&createHash('sha256').update(bytes).digest('hex')!==expected)throw new Error(`${source.id}: upstream source changed. Re-annotate/review it before replacing the evaluation fixture.`);
 await writeFile(path,bytes);console.log(`Downloaded ${source.id} into ignored evaluation storage.`);
 }catch(error){console.warn(`${source.id}: ${error.message} Existing cached bytes were preserved; continuing other sources.`);process.exitCode=1;}
}
