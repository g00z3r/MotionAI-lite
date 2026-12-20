import type { AcademicActivity, Assessment, DraftAssessment, StudentContext, SyllabusDraft } from './types';
import { isClassKind, seriesAt } from './academicCalendar';
export const academicTitleKey=(title:string)=>title.toLowerCase().replace(/examination/g,'exam').replace(/[^a-z0-9]/g,'');
export const isDatedAssessment=(row:DraftAssessment):row is DraftAssessment & {dueDate:string;weightPercent:number}=>
 row.include!==false&&!!row.dueDate&&row.weightPercent!==null&&!row.aggregate&&!row.informational&&!row.optional;

export const assessmentGroups=(state:Pick<StudentContext,'academicActivities'>,courseId:string)=>
  (state.academicActivities||[]).filter(row=>row.kind==='assessment'&&row.aggregate&&row.courseId===courseId);

export function assessmentGroupId(row:Assessment|AcademicActivity,groups:AcademicActivity[]){
  return row.groupId||('parentTitle' in row&&row.parentTitle?groups.find(group=>academicTitleKey(group.title)===academicTitleKey(row.parentTitle!))?.id:undefined);
}

export function reviewedSemesterBounds(draft:SyllabusDraft, semester:StudentContext['semester']) {
 const schedules=(draft.activities||[]).filter(row=>row.include!==false&&row.confirmed&&!row.optional&&isClassKind(row.kind)).flatMap(row=>row.schedule?[row.schedule]:[]);
 const start=[semester.start,...schedules.map(row=>row.startDate)].sort()[0];
 const end=[semester.end,...schedules.map(row=>row.endDate)].sort().at(-1)!;
 return start===semester.start&&end===semester.end?undefined:{start,end};
}

export function reviewIssues(draft:SyllabusDraft,state:Pick<StudentContext,'semester'>){
 const issues:{message:string;blocking?:boolean}[]=[];
 const assessments=draft.assessments.filter(row=>row.include!==false);
 const activities=(draft.activities||[]).filter(row=>row.include!==false);
 const within=(date:string)=>date>=state.semester.start&&date<=state.semester.end;
  const findDuplicate = <T,>(items: T[], keyOf: (item: T) => string) => {
    const seen = new Set<string>();
    for (const item of items) {
      const k = keyOf(item);
      if (!k) continue;
      if (seen.has(k)) return item;
      seen.add(k);
    }
    return undefined;
  };
  const dupAssessment = findDuplicate(assessments, a => a.existingId || academicTitleKey(a.title));
  if (dupAssessment) issues.push({ message: `Duplicate assessment "${dupAssessment.title}" — rename one entry or leave the extra copy out.`, blocking: true });
  for (const contact of draft.details?.people || []) if (contact.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact.email)) issues.push({ message: 'Correct the email for ' + (contact.name || 'the unnamed contact') + '.', blocking: true });
  const dupActivity = findDuplicate(activities, a => a.existingId || [a.kind, academicTitleKey(a.title), a.section || ''].join(':'));
  if (dupActivity) issues.push({ message: `Duplicate ${dupActivity.kind} "${dupActivity.title}"${dupActivity.section ? ` (${dupActivity.section})` : ''} — rename one entry or leave the extra copy out.`, blocking: true });
 for(const row of assessments){
   if(row.aggregate&&(row.dueDate||row.start||row.end))issues.push({message:`${row.title}: groups cannot have individual deadlines.`,blocking:true});
   if(row.parentTitle&&!assessments.some(parent=>parent.aggregate&&academicTitleKey(parent.title)===academicTitleKey(row.parentTitle!)))issues.push({message:`${row.title}: select an included group or make this a standalone assessment.`,blocking:true});
   if(row.flexible){
     const f=row.flexible, children=assessments.filter(child=>child.parentTitle===row.title);
     if(!row.aggregate||f.opens&&f.closes&&f.opens>f.closes||[f.opens,f.closes,f.milestone?.before].some(date=>date&&!within(date))||f.count&&f.milestone&&f.milestone.count>f.count)issues.push({message:`${row.title}: check the flexible requirement dates and counts.`,blocking:true});
     if(children.length&&f.count&&children.length>f.count)issues.push({message:`${row.title}: more components than the stated completion count.`});
   }
   if(!row.title.trim())issues.push({message:'Enter a title for each included assessment.',blocking:true});
   if(row.dueDate&&!within(row.dueDate))issues.push({message:`${row.title}: ${row.dueDate} is outside the selected semester.`,blocking:true});
   if((row.start||row.end)&&(!row.dueDate||!row.start||!row.end||Date.parse(row.start)>=Date.parse(row.end)))issues.push({message:`${row.title}: enter an ordered start and end time, or clear both time fields.`,blocking:true});
   if(row.quality?.status==='conflicting'&&!row.replace)issues.push({message:`${row.title}: choose a deadline or weight, or confirm that it should stay unresolved.`,blocking:true});
 }
 for(const {title,schedule} of activities)if(schedule){
   if(!schedule.weekdays.length)issues.push({message:`${title}: choose at least one day of the week.`,blocking:true});
   if(schedule.startTime>=schedule.endTime)issues.push({message:`${title}: the end time must be after the start time.`,blocking:true});
   if(schedule.startDate>schedule.endDate)issues.push({message:`${title}: the last date must be on or after the first date.`,blocking:true});
   if(!within(schedule.startDate)||!within(schedule.endDate))issues.push({message:
     `${title} runs ${schedule.startDate} through ${schedule.endDate}. Your semester runs ${state.semester.start} through ${state.semester.end}. Update the class dates, or confirm the class to extend the semester during import.`,blocking:true});
 }
 for(const row of draft.exceptions||[])if(!within(row.startDate)||!within(row.endDate)||row.startDate>row.endDate)issues.push({message:`${row.title}: correct the teaching exception dates.`,blocking:true});
 for(const group of assessments.filter(row=>row.aggregate&&row.weightPercent!==null&&!row.informational)){
   const shares=assessments.filter(row=>row.parentTitle===group.title&&!row.optional).reduce((sum,row)=>sum+(row.weightPercent??0),0);
   if(shares>group.weightPercent!+0.01)issues.push({message:`${group.title}: component weights exceed the stated group total. Check the grading structure before importing.`,blocking:true});
 }
 const top=assessments.filter(row=>!row.parentTitle&&!row.informational);
 const weight=top.reduce((sum,row)=>sum+(row.weightPercent??0),0);
 const flexible=draft.details?.gradingMode==='passFail'||draft.details?.gradingMode==='informational'||draft.knowledge?.some(f=>f.kind==='grading'&&/\b(?:bonus|extra credit)\b/i.test(f.text));
 if(!flexible&&(weight>100.01||weight>0&&Math.abs(weight-100)>0.01&&top.every(row=>row.weightPercent!==null))){
   issues.push({message:`Stated top-level grading weights total ${Number(weight.toFixed(2))}%. Check whether any component is missing or counted twice.`});
 }
 return issues;
}
export function syllabusDifferences(draft:SyllabusDraft,state:StudentContext,courseId:string){
 return draft.assessments.map((row,index)=>{
  const matches=state.assessments.filter(a=>a.courseId===courseId&&academicTitleKey(a.title)===academicTitleKey(row.title));
  const old=row.existingId?state.assessments.find(a=>a.id===row.existingId&&a.courseId===courseId):matches.length===1?matches[0]:undefined;
  const fact=!old?state.academicActivities?.find(a=>a.kind==='assessment'&&a.courseId===courseId&&academicTitleKey(a.title)===academicTitleKey(row.title)):undefined;
  const saved=old||fact;
  const label=(date:string|null|undefined,weight:number|null|undefined,start?:string,end?:string)=>
    [date||'undated',weight==null?'unknown weight':`${weight}%`,start&&end?`${start} to ${end}`:null].filter(Boolean).join(', ');
  const same=!!saved&&(!row.flexible||!!fact&&JSON.stringify(fact.flexible)===JSON.stringify(row.flexible))&&saved.dueDate===row.dueDate&&saved.weightPercent===row.weightPercent&&
    (!row.deadlineStatus||(saved.deadlineStatus==='tentative')===(row.deadlineStatus==='tentative'))&&(!row.start||!!old&&row.start===old.start&&row.end===old.end);
  return {index,existingId:old?.id,status:matches.length>1&&!old?'ambiguous':!saved?'new':same?'same':'conflict',
   before:saved?label(saved.dueDate,saved.weightPercent,old?.start,old?.end)+(old&&old.gradePercent!==null?`, grade ${old.gradePercent}%`:''):'',
   after:label(row.dueDate,row.weightPercent,row.start,row.end)};
 });
}
export function activityDifferences(draft:SyllabusDraft,state:StudentContext,courseId:string){
 return (draft.activities||[]).map(row=>{const previous=state.academicActivities?.find(a=>a.courseId===courseId&&a.kind===row.kind&&academicTitleKey(a.title)===academicTitleKey(row.title)&&a.section===row.section);const old=previous?seriesAt(previous,state.today):undefined;return {id:previous?.id,before:old?`${old.schedule?`${old.schedule.weekdays.join(', ')} · ${old.schedule.startTime}–${old.schedule.endTime} · ${old.schedule.startDate} to ${old.schedule.endDate}`:'schedule unknown'} · ${old.location||'location unknown'} · ${old.optional?'optional':old.confirmed?'protected':'unconfirmed'}`:null};});
}
