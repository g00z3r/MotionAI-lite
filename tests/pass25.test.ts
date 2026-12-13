import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServices } from '../server/core/services';
import { openStore } from '../server/core/store';
import { allocate } from '../server/features/academic/engine';
import { academicDeadlines, academicOccurrences } from '../shared/academicCalendar';
import { availabilityClock } from '../shared/availabilityTime';
import { timedBlocks } from '../src/features/academic-ui/calendarLayout';

const require=createRequire(import.meta.url);
const Zip=require('adm-zip') as new()=>{addFile(name:string,data:Buffer):void;toBuffer():Buffer};
const paragraph=(text:string,style?:string)=>`<w:p>${style?`<w:pPr><w:pStyle w:val="${style}"/></w:pPr>`:''}<w:r><w:t>${text.replaceAll('&','&amp;')}</w:t></w:r></w:p>`;
const table=(rows:string[][])=>'<w:tbl>'+rows.map(row=>'<w:tr>'+row.map(cell=>'<w:tc>'+paragraph(cell)+'</w:tc>').join('')+'</w:tr>').join('')+'</w:tbl>';
const docx=(body:string)=>{
  const zip=new Zip();
  zip.addFile('[Content_Types].xml',Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'));
  zip.addFile('word/document.xml',Buffer.from(`<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`));
  return zip.toBuffer().toString('base64');
};
const asText=(content:string)=>Buffer.from(content,'utf8').toString('base64');

async function workspace(run:(store:Awaited<ReturnType<typeof openStore>>,api:ReturnType<typeof createServices>,path:string)=>Promise<void>) {
  const dir=await mkdtemp(join(tmpdir(),'motion-pass25-'));
  const path=join(dir,'db.json');
  try{
    const store=await openStore(path);
    const api=createServices(store);
    const term=await api.createSemester({label:'Fall 2026',start:'2026-09-08',end:'2026-12-22'});
    await api.selectSemester({id:term.id});
    await run(store,api,path);
  }finally{await rm(dir,{recursive:true,force:true});}
}

test('DOCX shares semantic review, persists weighted and unweighted group leaves, contacts and reviewed teaching time',()=>workspace(async (store,api,path)=>{
  const filename='BIO 201.docx';
  const pdfBase64=docx([
    paragraph('Course code: BIO 201','Title'),paragraph('Course name: Applied Biology'),paragraph('Fall 2026'),
    paragraph('Instructor-Specific Course Information','Heading1'),paragraph('Professor: Dr. Maya Chen'),paragraph('Email: maya@example.org'),
    paragraph('Office: Science 201'),paragraph('Office hours Tuesday from 10:00am to 11:00am'),
    paragraph('Teaching Assistant: Alex Martin'),paragraph('alex@example.org'),paragraph('Questions about registration: admin@example.org and aide@example.org'),
    paragraph('Course delivery mode: In person.'),paragraph('Lecture LEC 01: Tuesdays 09:00–10:00'),
    paragraph('Assessment','Heading1'),
    table([['Assessment','Weight','Due date'],
      ['Active Learning Exercises','30%',''],['Active Learning Exercise 1','15%','October 21'],['Active Learning Exercise 2','15%','November 5'],
      ['Cumulative Project','50%',''],['Cumulative Project Part 1','','November 12'],['Cumulative Project Part 2','','December 3']]),
    paragraph('Quizzes: 20% (5 quizzes x 4% each). Weekly quiz opportunities are offered.'),
    paragraph('Students must complete at least two before October 22.'),
    paragraph('Week 5 | October 15: Reading Week/No Class'),
    paragraph('November 24: No class'),
  ].join(''));
  const prior=store.read();
  const result=await api.importSyllabus({filename,pdfBase64});
  const draft=result.draft!;
  assert.equal(store.read().revision,prior.revision);
  assert.equal(draft.details?.delivery,'In person');
  assert.ok(draft.details?.people?.find(p=>p.name==='Dr. Maya Chen'&&p.role==='instructor'&&p.email==='maya@example.org'&&p.office==='Science 201'));
  assert.ok(draft.details?.people?.find(p=>p.name==='Alex Martin'&&p.role==='ta'&&p.email==='alex@example.org'));
  assert.equal(draft.details?.people?.filter(p=>!p.name&&p.email).length,2);
  assert.ok(draft.activities?.some(a=>a.kind==='officeHours'&&a.contactId===draft.details?.people?.[0].id));
  const exercises=draft.assessments.find(row=>row.title==='Active Learning Exercises')!;
  assert.deepEqual([exercises.aggregate,exercises.dueDate,exercises.weightPercent],[true,null,30]);
  assert.deepEqual(draft.assessments.filter(row=>row.parentTitle===exercises.title).map(row=>row.weightPercent),[15,15]);
  const project=draft.assessments.find(row=>row.title==='Cumulative Project')!;
  assert.deepEqual(draft.assessments.filter(row=>row.parentTitle===project.title).map(row=>[row.dueDate,row.weightPercent]),[['2026-11-12',null],['2026-12-03',null]]);
  const timedPhase=draft.assessments.find(row=>row.title==='Cumulative Project Part 1')!;
  Object.assign(timedPhase,{start:'2026-11-12T14:30:00.000Z',end:'2026-11-12T15:00:00.000Z'});
  const quizzes=draft.assessments.find(row=>row.title==='Quizzes')!;
  assert.deepEqual([quizzes.dueDate,quizzes.weightPercent,quizzes.flexible?.count,quizzes.flexible?.itemWeight,quizzes.flexible?.cadence,quizzes.flexible?.milestone],
    [null,20,5,4,'weekly',{count:2,before:'2026-10-22'}]);
  assert.ok(project.evidence?.[0].locator?.startsWith('Table '));
  assert.equal(project.evidence?.[0].box,undefined);
  assert.equal(draft.suggestedWeeks?.[0].startDate,'2026-10-11');
  assert.equal(draft.suggestedWeeks?.[0].endDate,'2026-10-17');
  const lecture=draft.activities?.find(a=>a.kind==='lecture')!;
  assert.ok(lecture.include&&lecture.schedule);
  lecture.confirmed=true;
  const week=draft.exceptions?.find(e=>e.startDate==='2026-10-15')!;
  assert.equal(week.endDate,'2026-10-15');
  Object.assign(week,{startDate:'2026-10-11',endDate:'2026-10-17',kind:'week'});
  draft.courseName='Applied Biology, reviewed';
  const input={filename,pdfBase64,draft,semesterId:result.semesterId!,sourceRevision:result.sourceRevision!,importKey:result.importKey!};
  const saved=await api.confirmSyllabus(input);
  assert.equal((await api.confirmSyllabus(input)).documentId,saved.documentId);
  const rpt=await api.inspectDocument({id:saved.documentId,search:'Cumulative Project Part 1'});
  assert.equal(rpt.total,1);
  assert.ok(rpt.passages[0].locator);
  const reopened=await openStore(path);
  const state=reopened.read();
  assert.equal(state.courses[0].name,'Applied Biology, reviewed');
  assert.equal(state.documents.length,1);
  assert.equal(state.assessments.length,2);
  assert.equal(academicDeadlines(state).length,4);
  assert.ok(timedBlocks(state,'2026-11-12').some(block=>block.kind==='Assessment'&&block.start===9*60+30));
  const group=state.academicActivities!.find(row=>row.title===exercises.title)!;
  const projectGroup=state.academicActivities!.find(row=>row.title===project.title)!;
  assert.ok(state.assessments.every(row=>row.groupId===group.id));
  assert.equal(state.academicActivities!.filter(row=>row.groupId===projectGroup.id).length,2);
  assert.ok(academicOccurrences(state,'2026-10-13','2026-10-13').every(a=>a.optional));
  assert.ok(academicOccurrences(state,'2026-10-20','2026-10-20').some(a=>a.confirmed&&!a.optional));
  assert.ok(!academicOccurrences(state,'2026-11-24','2026-11-24').some(a=>!a.optional));
  assert.ok(timedBlocks(state,'2026-10-20').some(block=>block.kind==='Lecture'));
  const plannerApi=createServices(reopened);
  await plannerApi.recordGrade({assessmentId:state.assessments[0].id,gradePercent:60});
  await plannerApi.recordGrade({assessmentId:state.assessments[1].id,gradePercent:100});
  assert.equal(reopened.read().courses[0].currentGrade,80);
  await plannerApi.updateAvailability({availability:[{id:'study',weekday:2,startTime:'09:00',endTime:'13:00'}]});
  const working=reopened.read();
  const plan=allocate(working,'2026-10-19','2026-10-25');
  const classDay=plan.sessions.filter(session=>session.mode==='timed'&&session.date==='2026-10-20');
  assert.ok(classDay.every(session=>session.mode==='timed'&&session.start>='2026-10-20T14:00:00.000Z'));
  assert.deepEqual(plan,allocate({...working,academicActivities:working.academicActivities?.filter(row=>!row.aggregate)},'2026-10-19','2026-10-25'));
  await reopened.mutate(s=>{s.today='2026-10-23';});
  const quizGroup=working.academicActivities!.find(row=>row.title==='Quizzes')!;
  await plannerApi.reportFlexibleAssessment({id:quizGroup.id,date:'2026-10-21',completed:true});
  await plannerApi.reportFlexibleAssessment({id:quizGroup.id,date:'2026-10-22',completed:true});
  assert.deepEqual((await plannerApi.getAcademicProgress({})).flexibleAssessments?.find(row=>row.id===quizGroup.id),
    {id:quizGroup.id,completed:2,required:5,before:'2026-10-22',completedBefore:1,requiredBefore:2});
  const split=await plannerApi.saveAssessmentGroup({courseId:saved.courseId,title:'Independent phase',weightPercent:null,componentIds:[state.assessments[0].id]});
  assert.equal(reopened.read().assessments[0].groupId,split.id);
  await plannerApi.saveAssessmentGroup({id:group.id,courseId:saved.courseId,title:group.title,weightPercent:30,componentIds:[state.assessments[1].id],mergeFromId:split.id});
  assert.ok(reopened.read().assessments.every(row=>row.groupId===group.id));
  assert.deepEqual(reopened.read().assessments.map(row=>row.gradePercent),[60,100]);
}));

test('flexible recurrence remains unknown without frequency evidence; unsafe or unsupported document bodies fail read-only',()=>workspace(async (store,api)=>{
  const initial=store.read();
  const result=await api.importSyllabus({filename:'course.txt',pdfBase64:asText('Course code: SOC 220\nCourse name: Society\nFall 2026\nStudents complete five quizzes worth 4% each. Dates will be announced.\n')});
  assert.ok(result.draft?.assessments.some(row=>row.flexible?.count===5&&!row.flexible.cadence&&!row.dueDate));
  const bad=docx('x'.repeat(2*1024*1024));
  await assert.rejects(api.importSyllabus({filename:'oversize.docx',pdfBase64:bad}),/could not read the docx/i);
  await assert.rejects(api.importSyllabus({filename:'bad.docx',pdfBase64:Buffer.from('PK\u0003\u0004bad').toString('base64')}),/could not read the docx/i);
  await assert.rejects(api.importSyllabus({filename:'legacy.doc',pdfBase64:bad}),/PDF, DOCX or UTF-8/);
  assert.deepEqual(store.read(),initial);
}));

test('availability input and event previews preserve local clocks across DST, historical data and study protection',()=>workspace(async (store,api)=>{
  assert.deepEqual(['1900','19:00','2300','00:00','7:00 PM','7:00','2360'].map(value=>availabilityClock(value)),['19:00','19:00','23:00','00:00','19:00',undefined,undefined]);
  assert.equal(availabilityClock('00:00',true),'24:00');
  const profile={name:'Student',preferredSessionMinutes:35,studyPreference:'evening' as const};
  const availability=[{id:'study',weekday:4,startTime:'17:00',endTime:'24:00'}];
  await api.saveStudyPreferences({profile,availability});
  await assert.rejects(api.saveStudyPreferences({profile:{...profile,name:'Rollback'},availability:[...availability,{...availability[0],id:'overlap'}]}),/must not overlap/i);
  assert.equal(store.read().profile.name,'Student');
  const course=await api.saveCourse({code:'ECON 220',name:'Economics',color:'#123456',difficulty:3,confidence:3,targetGrade:85});
  await api.saveAcademicActivity({activity:{courseId:course.id,kind:'lab',title:'Lab',confirmed:true,optional:false,
    schedule:{startDate:'2026-10-01',endDate:'2026-11-30',weekdays:[4],startTime:'11:00',endTime:'12:00'}}});
  const plan=await api.generateSemesterPlan({start:'2026-10-29',end:'2026-11-12'});
  await api.applyScheduleChanges({proposalId:plan.id,approved:true});
  const recurring=await api.previewCommitmentChange({kind:'add',category:'work',title:'Shift',start:'2026-10-29T18:00:00-04:00',end:'2026-10-29T20:00:00-04:00',recurrence:{until:'2026-11-12'}});
  assert.equal(store.read().commitments.length,0);
  await assert.rejects(api.applyScheduleChanges({proposalId:recurring.id,approved:false}),/approv/i);
  await api.applyScheduleChanges({proposalId:recurring.id,approved:true});
  await assert.rejects(api.addCommitment({category:'personal',allDay:true,title:'Incorrect all-day event',start:'2026-11-01T01:00:00-04:00',end:'2026-11-02T00:00:00-05:00'}),/local midnight/);
  const off=await api.previewCommitmentChange({kind:'add',category:'personal',allDay:true,title:'Family event',start:'2026-11-01T00:00:00-04:00',end:'2026-11-02T00:00:00-05:00'});
  await api.applyScheduleChanges({proposalId:off.id,approved:true});
  const appointment=await api.previewCommitmentChange({kind:'add',category:'appointment',title:'Appointment',start:'2026-11-04T17:00:00-05:00',end:'2026-11-04T17:45:00-05:00'});
  await api.applyScheduleChanges({proposalId:appointment.id,approved:true});
  const events=store.read().commitments;
  const shifts=events.filter(event=>event.category==='work');
  assert.deepEqual(shifts.map(c=>c.start),['2026-10-29T18:00:00-04:00','2026-11-05T23:00:00.000Z','2026-11-12T23:00:00.000Z']);
  assert.equal(new Set(shifts.map(event=>event.seriesId)).size,1);
  assert.ok(timedBlocks(store.read(),'2026-11-05').some(event=>event.kind==='Work shift'&&event.start===18*60));
  assert.ok(timedBlocks(store.read(),'2026-11-04').some(event=>event.kind==='Appointment'));
  assert.ok(!timedBlocks(store.read(),'2026-11-01').some(event=>event.title==='Family event'));
  await api.saveTeachingException({exception:{title:'Reading break',kind:'week',startDate:'2026-11-01',endDate:'2026-11-07'}});
  const changed=store.read();
  assert.deepEqual(changed.commitments,events);
  assert.deepEqual(changed.availability,availability);
  assert.equal(academicOccurrences(changed,'2026-11-05','2026-11-05').length,0);
  assert.equal(academicOccurrences(changed,'2026-11-12','2026-11-12').length,1);
}));
