import { performance } from 'node:perf_hooks';
import { createSeed } from '../server/core/seed';
import { forecastWorkload } from '../server/features/academic/workloadForecast';
import { calendarDay } from '../shared/academicCalendar';
import { allocate } from '../server/features/academic/engine';

// Synthetic records only. Exclude storage, HTTP, rendering and process startup.
const s=createSeed();
s.today=calendarDay(s.semester.start,28);
s.assessments=Array.from({length:80},(_,i)=>{
  const course=s.courses[i%s.courses.length];
  const dueDate=calendarDay(s.today,4+Math.floor(i/4)*3);
  return {id:'task-'+i,courseId:course.id,title:i%3===0?'Problem set':'Essay',dueDate,weightPercent:5,gradePercent:null,
    workload:{releaseDate:calendarDay(dueDate,-14)}};
});
s.logs=[];s.sessions=[];
for (let i=0;i<100;i++) {
  const a=s.assessments[i%80], id='prior-'+i, due=calendarDay(s.today,-1-i%24);
  s.assessments.push({...a,id,dueDate:due,workload:{},gradePercent:75});
  for(let k=0;k<4;k++) {
    const date=calendarDay(due,k-3),sessionId=id+'-'+k;
    s.sessions.push({id:sessionId,courseId:a.courseId,assessmentId:id,title:a.title,date,status:'completed',durationMinutes:30,mode:'flexible'});
    s.logs.push({id:'report-'+sessionId,sessionId,date,status:'completed',outcome:k===3?'finished':'progress',actualMinutes:i%3===0?25:35});
  }
}
const measure=(fn:()=>unknown)=>{
  fn();
  const times=Array.from({length:15},()=>{const start=performance.now();fn();return performance.now()-start;}).sort((a,b)=>a-b);
  return {medianMs:Number(times[7].toFixed(1)),maximumMs:Number(times.at(-1)!.toFixed(1))};
};
const outlook=forecastWorkload(s);
console.log(JSON.stringify({days:Math.round((Date.parse(s.semester.end)-Date.parse(s.today))/86400000)+1,
  openTasks:outlook.items.length,historicalReports:s.logs.length,forecast:measure(()=>forecastWorkload(s)),
  twoWeekPlan:measure(()=>allocate(s,s.today,calendarDay(s.today,13))), responseBytes:Buffer.byteLength(JSON.stringify(outlook))}));
