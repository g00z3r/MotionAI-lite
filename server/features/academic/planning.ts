import { academicDeadlines } from '../../../shared/academicCalendar';
import { isAllDayEvent, localParts } from '../../../shared/calendarTime';
import type { ApplicationServices } from '../../../shared/services';
import type { DailyBriefing, StudentContext } from '../../../shared/types';
import { forecastWorkload } from './workloadForecast';
import { ServiceError } from '../../core/errors';
import { addDays } from './engine';
import { previewAfterEdit } from './services';

export function savePlanningAvailability(state: StudentContext, input: Parameters<ApplicationServices['updateAvailability']>[0], adapt = true) {
  const {availability,commitments}=input;
  if(new Set(availability.map(a=>a.id)).size!==availability.length) throw new ServiceError('INVALID_INPUT','Availability IDs must be unique.');
  for(const a of availability) if(a.startTime>=a.endTime||availability.some(b=>b.id!==a.id&&b.weekday===a.weekday&&a.startTime<b.endTime&&b.startTime<a.endTime)) throw new ServiceError('INVALID_INPUT','Availability ranges must not overlap and must end after they start.');
  if(commitments) {
    if(new Set(commitments.map(c=>c.id)).size!==commitments.length || commitments.some(c=>!Number.isFinite(Date.parse(c.start))||!Number.isFinite(Date.parse(c.end))||Date.parse(c.start)>=Date.parse(c.end))) throw new ServiceError('INVALID_INPUT','Commitments require unique IDs and valid start/end timestamps.');
    if(commitments.some(event=>event.allDay&&!isAllDayEvent(event.start,event.end,state.profile.timezone)))throw new ServiceError('INVALID_INPUT','All-day events must begin and end at local midnight.');
    for(const old of state.commitments.filter(c=>localParts(Date.parse(c.start),state.profile.timezone).date<state.today)) {
      if(!commitments.some(c=>c.id===old.id&&JSON.stringify(c)===JSON.stringify(old))) throw new ServiceError('HISTORY_PROTECTED','Past commitments cannot be changed.');
    }
    state.commitments=structuredClone(commitments);
  }
  state.availability=availability;
  if(adapt)previewAfterEdit(state,'Availability or commitments updated: move conflicts and respect rest days');
  return availability;
}

// Briefing totals and priorities are calculated against the active Store snapshot.
export function academicBriefing(state: StudentContext, date: string): DailyBriefing {
  const today=state.sessions.filter(s=>s.date===date&&s.status==='planned');
  const plannedMinutes=today.reduce((n,s)=>n+s.durationMinutes,0);
  const completedMinutes=state.logs.filter(l=>l.date===date).reduce((n,l)=>n+l.actualMinutes,0);
  const from = addDays(date, -6), through = addDays(date, 6);
  const deadlines=academicDeadlines(state).filter(a=>a.gradePercent===null&&a.dueDate>=date&&a.dueDate<=through)
    .sort((a,b)=>a.dueDate.localeCompare(b.dueDate));
  const short = forecastWorkload({...state,today:date}).items.filter(item=>item.missing && (item.due<=through || (!!item.startBy && item.startBy<=through))).map(item=>item.title);
  const milestones=(state.academicActivities||[]).flatMap(row=>{
    const rule=row.flexible?.milestone;
    if(!row.aggregate||row.optionalAssessment||!rule||rule.before<date||rule.before>addDays(date,7))return [];
    const remaining=rule.count-(row.completions||[]).filter(day=>day<rule.before).length;
    return remaining>0?[row.title+' needs '+remaining+' more before '+rule.before]:[];
  });
  const outcome = state.logs.filter(log=>log.date>=from && log.date<=date && log.outcome==='finished').at(-1);
  const finished = academicDeadlines(state).find(a=>a.id===state.sessions.find(s=>s.id===outcome?.sessionId)?.assessmentId);
  const struggling = state.courses.find(course=>state.logs.filter(log=>log.date>=from && log.date<=date && log.outcome==='struggling' &&
    state.sessions.some(s=>s.id===log.sessionId && s.courseId===course.id)).length >= 2);
  const unreachable = state.courses.find(course=>{
    const policy=course.details?.gradingPolicy;
    if ((policy?.mode ?? course.details?.gradingMode ?? 'weighted')!=='weighted' || policy?.executable===false) return false;
    const items=state.assessments.filter(a=>a.courseId===course.id);
    if (items.some(a=>a.groupId) || items.reduce((n,a)=>n+a.weightPercent,0)!==100) return false;
    return items.reduce((n,a)=>n+(a.gradePercent ?? 100)*a.weightPercent/100,0) + .05 < course.targetGrade;
  });
  const released = state.proposals.filter(item=>item.status==='applied'&&item.releaseAssessments?.includes(finished?.id??'')).at(-1)?.changes
    .filter(item=>item.before?.assessmentId===finished?.id&&!item.after&&item.before!.date>=date).length ?? 0;
  const text = [
    plannedMinutes ? `Today's study includes ${today.slice(0,3).map(s=>s.title).join(', ')}.`
      : state.courses.length ? 'You have no academic work planned today.' : 'Start by adding a course.',
    deadlines.length ? `Coming up soon are ${deadlines.slice(0,3).map(a=>`${a.title} on ${a.dueDate}`).join(', ')}.` : '',
    finished ? `You finished the planned study for ${finished.title}.${released?` That freed ${released} study ${released===1?'session':'sessions'} in your plan.`:''}` : '',
    short.length ? `More preparation may be needed for ${short.slice(0,3).join(', ')}. Consider checking what to prioritize with your instructor.` : '',
    struggling ? `You reported struggling with ${struggling.name} more than once this week. Consider taking specific questions to office hours.` : '',
    unreachable ? `Check your grade target for ${unreachable.name} against the remaining assessment weights.` : '',
    ...milestones.map(message=>message+'.')
  ].filter(Boolean).join(' ');
  return {id:`briefing-${date}`,date,plannedMinutes,completedMinutes,text};
}
