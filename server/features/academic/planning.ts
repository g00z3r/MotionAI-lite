import type { ApplicationServices } from '../../../shared/services';
import type { DailyBriefing, StudentContext } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { addDays, allocate, priority } from './engine';
import { previewAfterEdit } from './services';
import { localParts } from '../../../shared/calendarTime';

export function savePlanningAvailability(state: StudentContext, input: Parameters<ApplicationServices['updateAvailability']>[0], adapt = true) {
  const {availability,commitments}=input;
  if(new Set(availability.map(a=>a.id)).size!==availability.length) throw new ServiceError('INVALID_INPUT','Availability IDs must be unique.');
  for(const a of availability) if(a.startTime>=a.endTime||availability.some(b=>b.id!==a.id&&b.weekday===a.weekday&&a.startTime<b.endTime&&b.startTime<a.endTime)) throw new ServiceError('INVALID_INPUT','Availability ranges must not overlap and must end after they start.');
  if(commitments) {
    if(new Set(commitments.map(c=>c.id)).size!==commitments.length || commitments.some(c=>!Number.isFinite(Date.parse(c.start))||!Number.isFinite(Date.parse(c.end))||Date.parse(c.start)>=Date.parse(c.end))) throw new ServiceError('INVALID_INPUT','Commitments require unique IDs and valid start/end timestamps.');
    for(const old of state.commitments.filter(c=>localParts(Date.parse(c.start),state.profile.timezone).date<state.today)) {
      if(!commitments.some(c=>c.id===old.id&&JSON.stringify(c)===JSON.stringify(old))) throw new ServiceError('HISTORY_PROTECTED','Past commitments cannot be changed.');
    }
    state.commitments=structuredClone(commitments);
  }
  state.availability=availability;
  if(adapt)previewAfterEdit(state,'Availability or commitments updated: move conflicts and respect rest days');
  return availability;
}

// C can call this inside its existing briefing service; no scheduling or transport duplication.
export function academicBriefing(state: StudentContext, date: string): DailyBriefing {
  const today=state.sessions.filter(s=>s.date===date&&s.status==='planned');
  const plannedMinutes=today.reduce((n,s)=>n+s.durationMinutes,0);
  const completedMinutes=state.logs.filter(l=>l.date===date).reduce((n,l)=>n+l.actualMinutes,0);
  const courses=[...state.courses].sort((a,b)=>priority(state,b,date)-priority(state,a,date));
  const priorities=courses.slice(0,3).map(c=>{
    const hasGrade=c.currentGrade!==0||state.assessments.some(a=>a.courseId===c.id&&a.gradePercent!==null);
    return `${c.name} (confidence ${c.confidence}/5, difficulty ${c.difficulty}/5, ${hasGrade?`grade ${c.currentGrade}% toward a ${c.targetGrade}% goal`:`target ${c.targetGrade}%; grade unrecorded`})`;
  }).join('; ');
  const plan=today.map(s=>`${state.courses.find(c=>c.id===s.courseId)?.name}: ${s.durationMinutes} min${s.mode==='timed'?` at ${new Intl.DateTimeFormat('en-CA',{timeZone:state.profile.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(s.start))}`:' flexible'}`).join('; ');
  const deadlines=state.assessments.filter(a=>a.gradePercent===null&&a.dueDate>=date&&a.dueDate<=addDays(date,7)).sort((a,b)=>a.dueDate.localeCompare(b.dueDate)).map(a=>`${a.title} (${state.courses.find(c=>c.id===a.courseId)?.code}) due ${a.dueDate}`).join('; ');
  const catchUp=state.sessions.filter(s=>s.status==='planned'&&s.date>=date&&s.title==='Catch-up study').reduce((n,s)=>n+s.durationMinutes,0);
  const outstanding=allocate(state,date,state.profile.semesterEnd).outstandingCatchUpMinutes;
  const unreported=state.sessions.filter(s=>s.status==='planned'&&s.date<date).reduce((n,s)=>n+s.durationMinutes,0);
  const latest=state.proposals.at(-1);
  return {id:`briefing-${date}`,date,plannedMinutes,completedMinutes,text:`${state.profile.name.split(' ')[0]}, ${date} has ${plannedMinutes} minutes planned and ${completedMinutes} minutes logged. ${plan||'No study sessions scheduled.'} Priority courses: ${priorities||'Start by adding a course'}. Recommendations consider confidence, difficulty, grade gaps and deadline urgency. Upcoming deadlines: ${deadlines||'none in the next seven days'}. Outstanding catch-up: ${outstanding} min; ${catchUp} min currently scheduled. Past unreported work: ${unreported} min; report its actual result before recovery. ${latest?.sourceRevision===state.revision&&latest.clockKey===state.clock?.key?`Latest proposal: ${latest.reason}; ${latest.unscheduledMinutes} min could not fit.`:''}`};
}
