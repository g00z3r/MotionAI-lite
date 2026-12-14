import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createSeed} from '../server/core/seed';
import {importSyllabus} from '../server/features/academic/syllabus';
import {academicTitleKey,isDatedAssessment} from '../shared/syllabusReview';
import {syllabusExpected,syllabusStructures} from './syllabus-expected';
const sources=JSON.parse(await readFile('evaluation/syllabus-sources.json','utf8'));
const selected=process.argv.find(arg=>arg.startsWith('--ids='))?.slice(6).split(',');
const heldout=process.argv.includes('--heldout'),all=process.argv.includes('--all'),readOnly=process.argv.includes('--read-only'),results=[];
for(const source of sources.filter((s:{split:string;id:string})=>selected?selected.includes(s.id):s.split!=='local'&&(all||s.split===(heldout?'heldout':'development')))){
 const bytes=await readFile(`data/syllabus-corpus/${source.id}.pdf`),state=createSeed();state.semester={id:source.id,label:source.id,start:source.start,end:source.end};state.profile.semesterStart=source.start;state.profile.semesterEnd=source.end;state.today=source.start;
 const began=performance.now(),result=await importSyllabus({filename:source.filename||source.id+'.pdf',pdfBase64:bytes.toString('base64')},state),milliseconds=performance.now()-began,draft=result.draft!,expected=syllabusExpected[source.id];
 const matched=new Set<number>(),fields=[];
 for(const label of expected.assessments){const regex=new RegExp(label.pattern,'i');const i=draft.assessments.findIndex((a,i)=>!matched.has(i)&&regex.test(a.title));if(i>=0)matched.add(i);const actual=draft.assessments[i];fields.push({label:label.name,evidence:label.source,found:i>=0,dateCorrect:!!actual&&actual.dueDate===label.date,weightCorrect:!!actual&&actual.weightPercent===label.weight,expectedDate:label.date,actualDate:actual?.dueDate,expectedWeight:label.weight,actualWeight:actual?.weightPercent});}
 const semantic=(syllabusStructures[source.id]?.groups||[]).map(rule=>{
   const candidate=draft.assessments.find(row=>new RegExp(rule.pattern,'i').test(row.title));
   const children=(rule.children||[]).map(pattern=>({pattern,linked:!!candidate&&draft.assessments.some(row=>new RegExp(pattern,'i').test(row.title)&&!row.aggregate&&row.parentTitle&&academicTitleKey(row.parentTitle)===academicTitleKey(candidate.title))}));
   const flexible=rule.flexible?!!candidate?.flexible&&candidate.flexible.cadence==='weekly'&&candidate.flexible.count===rule.flexible.count&&candidate.flexible.itemWeight===rule.flexible.itemWeight&&candidate.flexible.milestone?.before===rule.flexible.before&&candidate.flexible.milestone.count===2:undefined;
   return {pattern:rule.pattern,validGroup:!!candidate&&!!candidate.aggregate&&candidate.dueDate===null&&!isDatedAssessment(candidate)&&candidate.weightPercent===rule.weight,children,flexible};
 });
 const aggregateDates=draft.assessments.filter(row=>row.aggregate&&row.dueDate).length;
 const dateAssociations=draft.assessments.filter(a=>a.dueDate!==null),matchedWrongDates=fields.filter(f=>f.found&&f.actualDate!==null&&!f.dateCorrect).length,unmatchedDateRows=draft.assessments.filter((a,i)=>!matched.has(i)&&a.dueDate!==null).length,wrongDates=matchedWrongDates+unmatchedDateRows;
 const recurrences=expected.recurrences.map(e=>({...e,found:!!draft.activities?.some(a=>a.kind===e.kind&&a.schedule&&a.schedule.startTime===e.start&&a.schedule.endTime===e.end&&JSON.stringify([...a.schedule.weekdays].sort())===JSON.stringify([...e.days].sort()))}));
 const falsePositives=draft.assessments.filter((_,i)=>!matched.has(i)).map(a=>({title:a.title,date:a.dueDate,weight:a.weightPercent}));
 results.push({id:source.id,split:source.split,sha256:createHash('sha256').update(bytes).digest('hex'),courseCorrect:draft.courseCode?.toLowerCase()===expected.code.toLowerCase(),courseCodeNeedsReview:expected.codeNeedsReview||false,courseConflictFlagged:!!expected.codeNeedsReview&&!draft.courseCode&&draft.warnings.some(warning=>warning.includes('Course code evidence differs')),expected:expected.assessments.length,extracted:draft.assessments.length,truePositives:matched.size,falsePositives,fields,semantic,aggregateDates,dateAssociations:dateAssociations.length,wrongDateAssociations:wrongDates,matchedWrongDates,unmatchedDateRows,recurrences,officeEntries:{expected:expected.officeEntries,found:draft.activities?.filter(a=>a.kind==='officeHours').length||0},review:{flagged: draft.assessments.filter(a=>a.quality?.status!=='confident').length+(draft.activities||[]).filter(a=>a.quality?.status!=='confident').length,missingFields:draft.assessments.reduce((n,a)=>n+Number(!a.aggregate&&a.dueDate===null)+Number(a.weightPercent===null),0),extraRowsToExclude:falsePositives.length,missingRows:expected.assessments.length-matched.size,matchedFieldEdits:fields.reduce((n,field)=>n+(field.found?Number(!field.dateCorrect)+Number(!field.weightCorrect):0),0)},milliseconds,source:source.url});
 if(!readOnly)await writeFile(`data/syllabus-corpus/${source.id}-evaluated-draft.json`,JSON.stringify(draft,null,2));
}
function summarize(selected:typeof results){
 const sum=(fn:(r:typeof results[number])=>number)=>selected.reduce((n,r)=>n+fn(r),0);
 const truePositives=sum(r=>r.truePositives),predicted=sum(r=>r.extracted),expected=sum(r=>r.expected);
 const durations=selected.map(r=>r.milliseconds).sort((a,b)=>a-b),mid=Math.floor(durations.length/2);
 return {documents:selected.length,truePositives,expected,missedRecords:expected-truePositives,unmatchedRecords:predicted-truePositives,
  assessmentPrecision:predicted?truePositives/predicted:null,assessmentRecall:expected?truePositives/expected:null,
  matchedDateAccuracy:truePositives?sum(r=>r.fields.filter(f=>f.dateCorrect).length)/truePositives:null,
  matchedWeightAccuracy:truePositives?sum(r=>r.fields.filter(f=>f.weightCorrect).length)/truePositives:null,
  courseIdentification:selected.length?selected.filter(r=>r.courseCorrect).length/selected.length:null,
  courseConflictsFlagged:sum(r=>Number(r.courseConflictFlagged)),courseConflictsExpected:sum(r=>Number(r.courseCodeNeedsReview)),
  groupsCorrect:sum(r=>r.semantic.filter(g=>g.validGroup).length),groupsExpected:sum(r=>r.semantic.length),
  childLinksCorrect:sum(r=>r.semantic.flatMap(g=>g.children).filter(c=>c.linked).length),childLinksExpected:sum(r=>r.semantic.flatMap(g=>g.children).length),
  flexibleRequirementsCorrect:sum(r=>r.semantic.filter(g=>g.flexible===true).length),flexibleRequirementsExpected:sum(r=>r.semantic.filter(g=>g.flexible!==undefined).length),
  invalidGroupDeadlines:sum(r=>r.aggregateDates),
  matchedWrongDates:sum(r=>r.matchedWrongDates),unmatchedDateRows:sum(r=>r.unmatchedDateRows),predictedDates:sum(r=>r.dateAssociations),
  recurrencesFound:sum(r=>r.recurrences.filter(v=>v.found).length),recurrencesExpected:sum(r=>r.recurrences.length),
  officeEntriesFound:sum(r=>Math.min(r.officeEntries.expected,r.officeEntries.found)),officeEntriesExpected:sum(r=>r.officeEntries.expected),
  missingFields:sum(r=>r.review.missingFields),minimumAssessmentEdits:sum(r=>r.review.missingRows+r.review.extraRowsToExclude+r.review.matchedFieldEdits),
  medianMs:durations.length?durations.length%2?durations[mid]:(durations[mid-1]+durations[mid])/2:null};
}
if(!results.length)throw new Error('No source IDs matched the evaluation selection.');
const summary=summarize(results),bySource={provided:summarize(results.filter(r=>r.split==='local')),public:summarize(results.filter(r=>r.split!=='local'))};
const output=process.env.SYLLABUS_EVAL_OUTPUT||`data/syllabus-corpus/deterministic-${all?'all':heldout?'heldout-initial':'development'}-results.json`;
if(!readOnly)await writeFile(output,JSON.stringify({note:'Small authored source-based diagnostic. Group totals, component links and flexible requirements are also scored separately. Field accuracies count unknown=null where annotated. Recurrence recall covers explicit complete wall-clock schedules. Office count does not establish correct person/time association. Unmatched dated rows are reported separately: they may be legitimate separate deadlines rather than proven wrong associations. Review effort is an edit-count proxy, not observed student usability.',summary,bySource,results},null,2));
console.log(JSON.stringify({summary,bySource},null,2));
if(process.argv.includes('--details'))for(const r of results){
 const fields=r.fields.filter(field=>!field.found||!field.dateCorrect||!field.weightCorrect);
 if(fields.length||r.falsePositives.length)console.log(JSON.stringify({source:r.id,fields,unmatched:r.falsePositives}));
}
