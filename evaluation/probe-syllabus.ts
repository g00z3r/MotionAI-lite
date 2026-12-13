import { readFile,writeFile,mkdir } from 'node:fs/promises';
import { PDFParse } from 'pdf-parse';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';
import { interpretSyllabus } from '../server/features/academic/syllabusInterpreter';
import { createSeed } from '../server/core/seed';
const sources=JSON.parse(await readFile('evaluation/syllabus-sources.json','utf8'));
const results=[];
await mkdir('data/syllabus-corpus',{recursive:true});
const selected=process.argv.find(arg=>arg.startsWith('--ids='))?.slice(6).split(',');
for(const source of sources.filter((s:{split:string;id:string})=>selected?selected.includes(s.id):s.split!=='local'&&(process.argv.includes('--all')||s.split==='development'))){
 const bytes=await readFile(`data/syllabus-corpus/${source.id}.pdf`),p=new PDFParse({data:bytes});let plain='',tables=0;
 const start=performance.now();
 try{plain=(await p.getText()).text;tables=(await p.getTable()).pages.reduce((n,p)=>n+p.tables.length,0);}finally{await p.destroy();}
 const baselineMs=performance.now()-start;
 const layout=await extractPdfLayout({filename:source.id+'.pdf',pdfBase64:bytes.toString('base64')});
 const state=createSeed();state.semester={id:source.id,label:source.id,start:source.start,end:source.end};state.profile.semesterStart=source.start;state.profile.semesterEnd=source.end;state.today=source.start;
 const draft=interpretSyllabus(layout,state);
 await writeFile(`data/syllabus-corpus/${source.id}-layout.json`,JSON.stringify(layout,null,2));
 await writeFile(`data/syllabus-corpus/${source.id}-draft.json`,JSON.stringify(draft,null,2));
 await writeFile(`data/syllabus-corpus/${source.id}.txt`,plain);
 results.push({id:source.id,split:source.split,pages:layout.pages,pdfParse:{textChars:plain.length,tables,milliseconds:baselineMs},layout:{rows:layout.rows.length,tables:layout.tables,milliseconds:layout.milliseconds},draft});
 console.log(source.id,JSON.stringify({courseCode:draft.courseCode,courseName:draft.courseName,assessments:draft.assessments.map(a=>[a.title,a.dueDate,a.weightPercent,a.aggregate]),activities:draft.activities?.map(a=>[a.title,a.schedule])}));
}
await writeFile('data/syllabus-corpus/probe-results.json',JSON.stringify(results,null,2));
