import type {ApplicationServices} from '../../../../shared/services';
import {createTools,resolveCourse,ToolError} from './tools';
// Browser speech fallback shares every command handler with VoiceOS; VoiceOS itself selects tools using its agent.
export function createBrowserConversation(services:ApplicationServices){
 const tools=new Map(createTools(services).map(t=>[t.name,t]));let lastCourse:string|undefined;let evening=false;let queue:Promise<unknown>=Promise.resolve();
 async function handle(text:string):Promise<Record<string,unknown>>{
  const ctx=await services.getStudentContext({});const lower=text.toLowerCase().replace(/[’]/g,"'");let course:string|undefined;
  try{course=resolveCourse(ctx,text).name;}catch{}
  async function call(name:string,args:Record<string,unknown>={}){const result=await tools.get(name)!.run(args);if(course)lastCourse=course;return {tool:name,...result};}
  if(/\b(approve|apply those|apply the changes|go ahead)\b/.test(lower))return call('approve_schedule_change');
  if(/\b(evening|check.?in|how did today)\b/.test(lower)){evening=true;const result=await call('evening_check_in');const first=((result as {sessions?:{course:string}[]}).sessions)?.[0];lastCourse=first?.course;return result;}
  if(/\b(what.*study|morning|briefing|today.s plan)\b/.test(lower))return call('get_daily_briefing');
  if(/\b(coming up|assignments|deadlines|exams)\b/.test(lower))return call('get_schedule',{start:'today'});
  if(/\b(adjust|reschedule|replan|re-plan|rebalance)\b/.test(lower))return call('replan_schedule',{reason:text});
  const grade=lower.match(/(?:got|scored|received)\s+(\d+(?:\.\d+)?)\s*(?:%|percent)?/);
  if(grade){if(!course)throw new ToolError('AMBIGUOUS','Which course is that grade for?');const assessment=lower.match(/midterm|final(?: exam)?|quiz(?:\s+\d+)?|assignment(?:\s+\d+)?/)?.[0];if(!assessment)throw new ToolError('AMBIGUOUS','Which assessment did you receive that grade on?');return call('record_grade',{course,assessment,gradePercent:Number(grade[1])});}
  if(/struggl|finding.*hard|lost in|confidence/.test(lower)){if(!course)throw new ToolError('AMBIGUOUS','Which subject feels difficult?');const rating=lower.match(/([1-5])\s*(?:out of|\/)\s*5/);return call('update_confidence',{course,confidence:rating?Number(rating[1]):2});}
  if(/can't study|cannot study|not available|unavailable/.test(lower)){const day=lower.match(/monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekends|weekdays/);if(!day)throw new ToolError('AMBIGUOUS','Which day should I make unavailable?');return call('set_availability',{days:day[0],action:'clear'});}
  const minutes=lower.match(/(\d+)\s*(?:minutes?|mins?)\b/);const missed=/didn't|did not|missed|skipped|couldn't|didn.t get around/.test(lower);
  if(minutes||missed||/finished|completed|studied/.test(lower)){
   course=course||lastCourse;if(!course){const ids=[...new Set(ctx.sessions.filter(s=>s.status==='planned'&&s.date===ctx.today).map(s=>s.courseId))];if(ids.length===1)course=ctx.courses.find(c=>c.id===ids[0])?.name;}
   if(evening){if(!course)throw new ToolError('AMBIGUOUS','Which course did you study?');return call('evening_check_in',{reports:[{course,status:missed?'missed':'completed',...(minutes?{actualMinutes:Number(minutes[1])}:{})}],note:text});}
   return call('log_study',{...(course?{course}:{}),status:missed?'missed':'completed',...(minutes?{actualMinutes:Number(minutes[1])}:{}),date:'today'});
  }
  return {message:'Try asking what to study today, reporting a grade or study time, saying a subject is difficult, or asking to adjust your plan. For broader natural conversation, use VoiceOS Agent Mode with Motion Planner enabled.',clarification:true};
 }
 return (text:string)=>{const result=queue.then(()=>handle(text));queue=result.catch(()=>{});return result;};
}
