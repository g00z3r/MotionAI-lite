import type { AcademicActivity, AcademicOccurrence, StudentContext } from './types';
import { instant } from './calendarTime';

const dayMs=86400000;
export const calendarDay=(date:string,n:number)=>new Date(Date.parse(`${date}T12:00:00Z`)+n*dayMs).toISOString().slice(0,10);
export const calendarWeekday=(date:string)=>(new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1;
const minute=(time:string)=>Number(time.slice(0,2))*60+Number(time.slice(3));
export function activityAt(activity:AcademicActivity,date:string):AcademicActivity & {cancelled?:boolean}{
 let result={...activity};
 for(const change of [...(activity.changes||[])].sort((a,b)=>a.from.localeCompare(b.from)))if(change.from<=date)result={...result,...change.patch};
 for(const exception of activity.exceptions||[])if(exception.date===date)result={...result,...exception.patch};
 return result;
}
// Weekly recurrence reuses the planner's weekday/date and wall-clock abstractions.
// Occurrence identity stays anchored to the series and local date across edits/DST.
export function academicOccurrences(state:Pick<StudentContext,'semester'|'profile'|'academicActivities'|'academicExceptions'>,start:string,end:string):AcademicOccurrence[]{
 const result:AcademicOccurrence[]=[];
 const first=[start,state.semester.start].sort().at(-1)!,last=[end,state.semester.end].sort()[0];
 for(let date=first;date<=last;date=calendarDay(date,1))for(const series of state.academicActivities||[]){
   const a=activityAt(series,date),schedule=a.schedule;
   if(!schedule||a.cancelled||date<schedule.startDate||date>schedule.endDate||!schedule.weekdays.includes(calendarWeekday(date)))continue;
   const monday=(d:string)=>calendarDay(d,1-calendarWeekday(d));
   const weeks=Math.round((Date.parse(monday(date))-Date.parse(monday(schedule.startDate)))/(7*dayMs));
   if(weeks%(schedule.intervalWeeks||1))continue;
   if((state.academicExceptions||[]).some(e=>(!e.courseId||e.courseId===a.courseId)&&date>=e.startDate&&date<=e.endDate))continue;
   result.push({id:`${a.id}@${date}`,activityId:a.id,courseId:a.courseId,kind:a.kind,title:a.title,date,start:new Date(instant(date,minute(schedule.startTime),state.profile.timezone)).toISOString(),end:new Date(instant(date,minute(schedule.endTime),state.profile.timezone)).toISOString(),location:a.location,optional:a.optional,confirmed:a.confirmed});
 }
 return result;
}
