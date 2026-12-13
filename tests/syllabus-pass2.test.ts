import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { academicDeadlines } from '../shared/academicCalendar';
import { createServices } from '../server/core/services';
import { createSeed } from '../server/core/seed';
import { openStore } from '../server/core/store';
import { importSyllabus } from '../server/features/academic/syllabus';
import { extractPdfLayout } from '../server/features/academic/pdfLayout';
import { syllabusDates } from '../server/features/academic/syllabusDates';
import { imageOnlyPdf, positionedPdf } from './pdf-fixture';

test('dated candidates retain term evidence, numeric ambiguity and weekday conflicts',async()=>{
 const state=createSeed();
 assert.deepEqual(syllabusDates('October 22nd',null,state).dates,[]);
 assert.deepEqual(syllabusDates('October 22nd',null,state,true).dates,['2026-10-22']);
 assert.deepEqual(syllabusDates('10/11/2026','Fall 2026',state).options,['2026-10-11','2026-11-10']);
 assert.deepEqual(syllabusDates('13/10/25','Fall 2026',state).dates,[]);
 assert.deepEqual(syllabusDates('Monday, October 22, 2026','Fall 2026',state).options,['2026-10-22']);
 assert.deepEqual(syllabusDates('October 12 to 16, 2026','Fall 2026',state).dates,['2026-10-12','2026-10-16']);
});

test('table roles stay in their columns and two-column prose retains separate reading order',async()=>{
 const pdfBase64=positionedPdf([
  {text:'ART 3DF3 Design History',y:745},{text:'Fall 2026',y:727},
  {text:'Assessment',x:45,y:690},{text:'Due date',x:250,y:690},{text:'Weight',x:380,y:690},
  {text:'Studio portfolio',x:45,y:672},{text:'October 24, 2pm-3pm',x:250,y:672},{text:'30%',x:380,y:672},
  {text:'Final examination',x:45,y:654},{text:'TBA',x:250,y:654},{text:'40%',x:380,y:654},
  {text:'First independent paragraph line A.',x:45,y:580},{text:'Second independent paragraph line A.',x:330,y:580},
  {text:'First independent paragraph line B.',x:45,y:566},{text:'Second independent paragraph line B.',x:330,y:566},
  {text:'First independent paragraph line C.',x:45,y:552},{text:'Second independent paragraph line C.',x:330,y:552},
  {text:'Week 5: October 5, 2026',y:510},
  {text:'Design essay due Week 5 worth 30%',y:490}
 ]);
 const input={filename:'outline.pdf',pdfBase64};
 const layout=await extractPdfLayout(input);
 assert.deepEqual(layout.rows.filter(row=>row.column!==undefined).map(row=>row.column),[0,0,0,1,1,1]);
 assert.ok(layout.rows.some(row=>row.cells.some(cell=>cell.font)));
 const {draft}=await importSyllabus(input,createSeed());
 const portfolio=draft!.assessments.find(row=>row.title==='Studio portfolio')!;
 assert.equal(portfolio.dueDate,'2026-10-24');
 assert.equal(portfolio.weightPercent,30);
 assert.equal(portfolio.start,'2026-10-24T18:00:00.000Z');
 assert.equal(portfolio.evidence![0].method,'table');
 assert.ok(portfolio.evidence![0].box!.width>250);
 assert.equal(draft!.assessments.find(row=>row.title==='Final examination')?.deadlineStatus,'unannounced');
 const essay=draft!.assessments.find(row=>row.title==='Design essay')!;
 assert.equal(essay.dueDate,null);
 assert.ok(essay.quality?.reasons.some(reason=>/Week 5 is listed with 2026-10-05/.test(reason)));
 assert.deepEqual((await importSyllabus(input,createSeed())).draft,draft);
});

test('numbered grading prose, alternate weighting, and selected recurrence save in one transaction',async()=>{
 const directory=await mkdtemp(join(tmpdir(),'motion-syllabus-review-'));
 try{
  const path=join(directory,'db.json'),store=await openStore(path),services=createServices(store);
  await store.mutate(s=>{s.academicActivities=[];s.sessions=[];s.logs=[];s.assessments=[];});
  const pdfBase64=positionedPdf([
   {text:'HUM 3AB2 Civic Practices'}, {text:'Fall 2026'},
   {text:'Assessment'},{text:'1. Studio Exercises: 30% (2 exercises x 15%), October 23,'},
   {text:'November 6, via the course site.'},{text:'2. Final project: 70%, due November 20.'},
   {text:'Alternative grading scheme: the project may replace the exercises.'},
   {text:'Best of three bonus marks may be added.'},{text:'Lab section L01: Tuesdays 14:00 to 15:00 every other week'},
   {text:'Lab section L01: Tuesdays 14:00 to 15:00 every other week'},
   {text:'Lab section L02: Thursdays 14:00 to 15:00'}
  ]);
  const filename='outline.pdf',preview=await services.importSyllabus({filename,pdfBase64}),draft=preview.draft!;
  assert.equal(draft.details?.gradingMode,'informational');
  assert.ok(draft.knowledge?.some(note=>note.kind==='grading'&&note.text.includes('Best of three')));
  assert.deepEqual(draft.assessments.filter(row=>row.parentTitle).map(row=>[row.dueDate,row.weightPercent]),[['2026-10-23',15],['2026-11-06',15]]);
  const sections=draft.activities!.filter(row=>row.kind==='lab');
  assert.equal(sections.length,2);
  assert.ok(sections.every(row=>row.include===false&&!row.confirmed));
  const chosen=sections.find(row=>row.section==='L01')!;
  assert.equal(chosen.schedule?.intervalWeeks,2);
  chosen.include=true;chosen.confirmed=true;
  const confirm={filename,pdfBase64,importKey:preview.importKey!,semesterId:preview.semesterId!,sourceRevision:preview.sourceRevision!,draft};
  const before=await readFile(path,'utf8');
  const duplicate=structuredClone(confirm);
  duplicate.draft.assessments.push(duplicate.draft.assessments[0]);
  await assert.rejects(services.confirmSyllabus(duplicate),/duplicate/i);
  assert.equal(await readFile(path,'utf8'),before);
  const saved=await services.confirmSyllabus(confirm),state=store.read();
  assert.equal(saved.assessments,0);
  assert.equal(state.courses.find(row=>row.id===saved.courseId)?.details?.gradingMode,'informational');
  assert.equal(state.academicActivities?.filter(row=>row.courseId===saved.courseId&&row.confirmed).length,1);
  assert.deepEqual(academicDeadlines(state).filter(row=>row.courseId===saved.courseId).map(row=>[row.dueDate,row.weightPercent]),
   [['2026-10-23',null],['2026-11-06',null],['2026-11-20',null]]);
  assert.match((await services.getDailyBriefing({date:state.today})).text,/Studio Exercise 1/);
  const reopened=await openStore(path);
  assert.equal(reopened.read().documents.find(row=>row.id===saved.documentId)?.knowledge?.[0].kind,'grading');
  assert.equal(JSON.stringify(reopened.read().academicActivities),JSON.stringify(state.academicActivities));
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('manual scan review keeps the PDF and malformed input still fails',async()=>{
 const state=createSeed(),pdfBase64=imageOnlyPdf();
 const preview=await importSyllabus({filename:'scan.pdf',pdfBase64,manual:true},state);
 assert.deepEqual(preview.draft?.assessments,[]);
 assert.equal(preview.text,'');
 assert.ok(preview.importKey&&preview.draft?.warnings.some(w=>w.includes('no readable text')));
 await assert.rejects(importSyllabus({filename:'invalid.pdf',pdfBase64:Buffer.from('%PDF-1.1 broken').toString('base64'),manual:true},state),/Could not read this PDF/);
});
