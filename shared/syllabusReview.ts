import type { StudentContext, SyllabusDraft } from './types';
import { activityAt } from './academicCalendar';
export const academicTitleKey=(title:string)=>title.toLowerCase().replace(/examination/g,'exam').replace(/[^a-z0-9]/g,'');
export function syllabusDifferences(draft:SyllabusDraft,state:StudentContext,courseId:string){
 return draft.assessments.map((row,index)=>{
  const matches=state.assessments.filter(a=>a.courseId===courseId&&academicTitleKey(a.title)===academicTitleKey(row.title));
  const old=matches.length===1?matches[0]:undefined;
  return {index,existingId:old?.id,status:matches.length>1?'ambiguous':!old?'new':old.dueDate===row.dueDate&&old.weightPercent===row.weightPercent?'same':'conflict',before:old?`${old.dueDate}, ${old.weightPercent}%${old.gradePercent!==null?`, grade ${old.gradePercent}%`:''}`:'',after:`${row.dueDate??'undated'}, ${row.weightPercent??'unknown'}%`};
 });
}
export function activityDifferences(draft:SyllabusDraft,state:StudentContext,courseId:string){
 return (draft.activities||[]).map(row=>{const previous=state.academicActivities?.find(a=>a.courseId===courseId&&a.kind===row.kind&&academicTitleKey(a.title)===academicTitleKey(row.title)&&a.section===row.section);const old=previous?activityAt(previous,state.today):undefined;return {id:previous?.id,before:old?`${old.schedule?`${old.schedule.weekdays.join(', ')} · ${old.schedule.startTime}–${old.schedule.endTime} · ${old.schedule.startDate} to ${old.schedule.endDate}`:'schedule unknown'} · ${old.location||'location unknown'} · ${old.optional?'optional':old.confirmed?'protected':'unconfirmed'}`:null};});
}
