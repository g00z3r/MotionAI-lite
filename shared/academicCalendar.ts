import type { AcademicActivity, AcademicOccurrence, Assessment, StudentContext } from './types';
import { instant } from './calendarTime';

const dayMs=86400000;
export const calendarDay=(date:string,n:number)=>new Date(Date.parse(`${date}T12:00:00Z`)+n*dayMs).toISOString().slice(0,10);
export const calendarWeekday=(date:string)=>(new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1;
const minute=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3));
export const activityLabels:Record<AcademicActivity['kind'],string>={lecture:'Lecture',tutorial:'Tutorial',lab:'Lab',seminar:'Seminar',workshop:'Workshop',class:'Class',officeHours:'Office hours',review:'Review session',help:'Help session',reading:'Reading',preparation:'Preparation',assessment:'Assessment'};
export const classKinds=['lecture','tutorial','lab','seminar','workshop','class'] as const;
export const isClassKind=(kind: AcademicActivity['kind']):kind is typeof classKinds[number]=>
 classKinds.some(value=>value===kind);
export const namedTeachingBreak = /\b(?:reading\s+(?:week|break|period)|(?:fall|autumn|winter|spring|mid[- ]term)\s+(?:reading\s+)?(?:break|recess)|(?:study|teaching)\s+(?:week|break|recess))\b/i;

export function semesterBreakSuggestions(state: StudentContext) {
  const domains = new Set(state.courses.flatMap(course => (course.details?.people ?? []).flatMap(person => {
    const domain = person.role === 'instructor' && person.email?.split('@').at(-1)?.toLowerCase();
    return domain && /\.(?:edu|ca|ac\.uk)$/.test(domain) ? [domain] : [];
  })));
  if (domains.size > 1) return [];
  const byWeek = new Map<string, Map<string, Set<string>>>();
  for (const item of state.academicExceptions ?? []) {
    if (!item.courseId || !item.evidence?.some(evidence => namedTeachingBreak.test(evidence.text))) continue;
    const monday = calendarDay(item.startDate, 1 - calendarWeekday(item.startDate));
    if (item.endDate > calendarDay(monday, 6) || item.startDate < state.semester.start) continue;
    const courses = byWeek.get(monday) ?? new Map<string, Set<string>>();
    const dates = courses.get(item.courseId) ?? new Set<string>();
    dates.add(item.startDate);
    dates.add(item.endDate);
    courses.set(item.courseId, dates);
    byWeek.set(monday, courses);
  }
  return [...byWeek].sort(([a], [b]) => a.localeCompare(b)).flatMap(([monday, courses]) => {
    const dates = new Set([...courses.values()].flatMap(values => [...values]));
    if (courses.size < 2 || dates.size < 2) return [];
    const startDate = [monday, state.semester.start, state.today].sort().at(-1)!;
    const endDate = [calendarDay(monday, 6), state.semester.end].sort()[0];
    if (startDate > endDate || state.academicExceptions?.some(item => !item.courseId &&
        item.startDate <= startDate && item.endDate >= endDate)) return [];
    const classes = academicOccurrences(state, startDate, endDate).filter(item => item.confirmed && !item.optional && isClassKind(item.kind));
    return classes.length ? [{ startDate, endDate, courseIds: [...courses.keys()], classes }] : [];
  });
}
export const eventLabels = {personal:'Personal',work:'Work shift',appointment:'Appointment',timeOff:'Time off'} as const;
export function deliveryLabel(value?:string|null) {
 const key=value?.trim().toLowerCase().replace(/[.\s&_-]+/g,' ')?.trim();
 if(!key)return '';
 if(/^(?:in person|face to face|on campus|onsite|on site)$/.test(key))return 'In person';
 if(/asynchronous/.test(key)&&!/\b(?:hybrid|mixed)\b/.test(key))return 'Online, asynchronous';
 if(/synchronous/.test(key)&&!/\b(?:hybrid|mixed)\b/.test(key))return 'Online, synchronous';
 if(/^(?:online|remote|virtual)$/.test(key))return 'Online';
 if(/^(?:hybrid|blended|mixed)$/.test(key))return 'Hybrid';
 return value?.trim().replace(/\s+/g,' ')||'';
}
export function academicDeadlines(state:Pick<StudentContext,'assessments'|'academicActivities'>):(Omit<Assessment,'weightPercent'>&{weightPercent:number|null})[]{
 const reviewed=(state.academicActivities||[]).flatMap(row=>row.kind==='assessment'&&row.dueDate&&!row.aggregate&&!row.optionalAssessment?
  [{id:row.id,courseId:row.courseId,title:row.title,remainingCorrection:row.remainingCorrection,workload:row.workload,estimatedStudyMinutes:row.estimatedStudyMinutes,dueDate:row.dueDate,start:row.start,end:row.end,gradePercent:null,groupId:row.groupId,
    deadlineStatus:row.deadlineStatus==='tentative'?'tentative' as const:undefined,weightPercent:row.informational?null:row.weightPercent??null}]:[]);
 return [...state.assessments,...reviewed];
}
export function seriesAt(activity:AcademicActivity,date:string):AcademicActivity & {cancelled?:boolean}{
 let result={...activity};
 for(const change of [...(activity.changes||[])].sort((a,b)=>a.from.localeCompare(b.from)))if(change.from<=date)result={...result,...change.patch};
 return result;
}
export function activityAt(activity:AcademicActivity,date:string):AcademicActivity & {cancelled?:boolean}{
 let result=seriesAt(activity,date);
 for(const exception of activity.exceptions||[])if(exception.date===date)result={...result,...exception.patch};
 return result;
}
export function scheduleRepeatsOn(schedule:AcademicActivity['schedule'],date:string){
 if(!schedule||date<schedule.startDate||date>schedule.endDate||!schedule.weekdays.includes(calendarWeekday(date)))return false;
 const monday=(d:string)=>calendarDay(d,1-calendarWeekday(d));
 const weeks=Math.round((Date.parse(monday(date))-Date.parse(monday(schedule.startDate)))/(7*dayMs));
 return weeks%(schedule.intervalWeeks||1)===0;
}
// Weekly recurrence reuses the planner's weekday/date and wall-clock abstractions.
// Occurrence identity stays anchored to the series and local date across edits/DST.
export function academicOccurrences(state:Pick<StudentContext,'semester'|'profile'|'academicActivities'|'academicExceptions'>,start:string,end:string):AcademicOccurrence[]{
 const result:AcademicOccurrence[]=[];
 const first=[start,state.semester.start].sort().at(-1)!,last=[end,state.semester.end].sort()[0];
 for(let date=first;date<=last;date=calendarDay(date,1))for(const series of state.academicActivities||[]){
   const a=activityAt(series,date),schedule=a.schedule;
   if(!schedule||a.cancelled||!scheduleRepeatsOn(schedule,date))continue;
   if(isClassKind(a.kind)&&series.exceptions?.some(e=>e.date===date)){
     const base=seriesAt(series,date);
     if(base.cancelled||!scheduleRepeatsOn(base.schedule,date))continue;
   }
   if (!a.optional && (state.academicExceptions || []).some(e => {
     if (date < e.startDate || date > e.endDate) return false;
     if (e.courseId) return e.courseId === a.courseId && (!e.activityIds || e.activityIds.includes(a.id));
     const explicitMeeting = series.exceptions?.some(exception => exception.date === date && exception.patch.confirmed === true);
     return isClassKind(a.kind) && !explicitMeeting;
   })) continue;
   result.push({id:`${a.id}@${date}`,activityId:a.id,courseId:a.courseId,kind:a.kind,title:a.title,date,start:new Date(instant(date,minute(schedule.startTime),state.profile.timezone)).toISOString(),end:new Date(instant(date,minute(schedule.endTime),state.profile.timezone)).toISOString(),location:a.location,optional:a.optional,confirmed:a.confirmed});
 }
 return result;
}
