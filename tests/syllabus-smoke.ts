// Run: node --import tsx tests/syllabus-smoke.ts <CSC300H1S-Winter2025.pdf> [--live]
// Default uses a clearly marked provider stub; PDF parsing and all persistence/planning are real.
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { createServices } from '../server/core/services';
import { extractPdfText } from '../server/features/academic/syllabus';

const filename=process.argv[2];
if(!filename)throw new Error('Pass the public CSC300H1S-Winter2025.pdf syllabus path.');
const input={filename:'CSC300H1S-Winter2025.pdf',pdfBase64:(await readFile(filename)).toString('base64')};
const text=await extractPdfText(input);
assert.match(text,/midterm test \(30%\)/i);
assert.match(text,/exact date TBA/i);
const live=process.argv.includes('--live');
const originalFetch=globalThis.fetch, originalKey=process.env.OPENAI_API_KEY;
if(live&&!originalKey)throw new Error('--live requires a server-side OPENAI_API_KEY.');
const directory=await mkdtemp(join(tmpdir(),'motion-syllabus-'));
try{
 const store=await openStore(join(directory,'db.json'));
 const services=createServices(store);
 const semester=await services.createSemester({label:'Winter 2025 syllabus smoke',start:'2025-01-06',end:'2025-04-30'});
 await services.selectSemester({id:semester.id});
 if(!live){
  process.env.OPENAI_API_KEY='smoke-test-placeholder';
  globalThis.fetch=async(url,options)=>{
   assert.equal(url,'https://api.openai.com/v1/chat/completions');
   const request=JSON.parse(String(options?.body));
   assert.equal(request.response_format.json_schema.strict,true);
   assert.ok(request.messages[1].content.includes(text));
   return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({courseName:null,courseCode:'CSC300',assessments:[{title:'Midterm',dueDate:null,weightPercent:30},{title:'Final Exam',dueDate:null,weightPercent:35},{title:'Tutorial participation',dueDate:null,weightPercent:35}],warnings:['Midterm has alternate section dates; final exam exact date TBA.']})}}]});
  };
 }
 const before=store.read();
 const result=await services.importSyllabus(input);
 assert.equal(result.source,'ai');assert.ok(result.draft);
 assert.deepEqual(store.read(),before,'extraction must not persist anything');
 assert.ok(result.warnings.length);
 if(!live){assert.equal(result.draft.assessments[1].dueDate,null);assert.equal(result.assessments.length,0);}
 // Simulate a student confirming a section date, entering their course name and excluding TBA rows.
 const course=await services.saveCourse({name:'Computers and Society (student confirmed)',code:'CSC300',color:result.course.color,difficulty:result.course.difficulty,confidence:result.course.confidence,targetGrade:result.course.targetGrade});
 assert.equal(store.read().goals.find(g=>g.courseId===course.id)?.weeklyMinutes,240);
 await services.saveAssessment({courseId:course.id,title:'Midterm (student selected section)',dueDate:'2025-02-10',weightPercent:30});
 await services.saveDocument({courseId:course.id,title:'Syllabus',...{filename:input.filename,base64:input.pdfBase64}});
 await services.updateAvailability({availability:Array.from({length:5},(_,i)=>({id:`window-${i}`,weekday:i+1,startTime:'09:00',endTime:'17:00'}))});
 const proposal=await services.generateSemesterPlan({start:semester.start,end:semester.end});
 assert.ok(proposal.changes.some(c=>c.after?.courseId===course.id));
 await assert.rejects(services.applyScheduleChanges({proposalId:proposal.id,approved:false}),/Approve/);
 await services.applyScheduleChanges({proposalId:proposal.id,approved:true});
 const state=store.read();
 assert.ok(state.sessions.some(s=>s.courseId===course.id));
 assert.equal(state.documents.length,1);
 const reopened=await openStore(join(directory,'db.json'));
 assert.deepEqual(reopened.read(),JSON.parse(JSON.stringify(state)),'saved JSON survives restart');
 console.log(JSON.stringify({provider:live?'LIVE OPENAI':'STUBBED OPENAI (not live AI verification)',pdfCharacters:text.length,preview:result.draft,courseGoal:state.goals[0],sessions:state.sessions.length,unscheduledMinutes:proposal.unscheduledMinutes,persisted:true},null,2));
}finally{
 globalThis.fetch=originalFetch;
 if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;
 await rm(directory,{recursive:true,force:true});
}
