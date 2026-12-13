import { createHash } from 'node:crypto';
import type { Course, StudentContext, StudySession } from '../../../shared/types';
import { ServiceError } from '../../core/errors';

const DAY = 86400000;
export const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DAY);
const week = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));
const uuid = (key: string) => {
  const h = createHash('sha256').update(key).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;
};

import { instant, localParts } from '../../../shared/calendarTime';
export { instant } from '../../../shared/calendarTime';
import { academicDeadlines, academicOccurrences, calendarWeekday, isClassKind } from '../../../shared/academicCalendar';
type Slot = { start: number; end: number };
const MINUTE = 60000;
const CLASS_BUFFER = 15 * MINUTE;
const MIN_CLASS_GAP = 30 * MINUTE;
const CLASS_REVIEW_WINDOW = 90 * MINUTE;
function subtract(slots: Slot[], start: number, end: number): Slot[] {
  return slots.flatMap(s => end <= s.start || start >= s.end ? [s] : [
    ...(start > s.start ? [{start:s.start,end:start}] : []),
    ...(end < s.end ? [{start:end,end:s.end}] : [])
  ]);
}
function mergeSlots(raw: Slot[]): Slot[] {
  raw.sort((a,b)=>a.start-b.start);
  const slots: Slot[] = [];
  for (const slot of raw) {
    const last = slots.at(-1);
    if (last && slot.start <= last.end) last.end = Math.max(last.end, slot.end);
    else slots.push(slot);
  }
  return slots;
}
function capacity(state: StudentContext, date: string) {
  const weekday = calendarWeekday(date);
  const clock = (s: string) => Number(s.slice(0,2))*60+Number(s.slice(3));
  const manual = state.availability.filter(a=>a.weekday===weekday).map(a=>({start:instant(date,clock(a.startTime),state.profile.timezone),end:instant(date,clock(a.endTime),state.profile.timezone)}));
  const protectedActivities = academicOccurrences(state,date,date).filter(a=>a.confirmed&&!a.optional);
  const classes = protectedActivities.filter(a=>isClassKind(a.kind)).map(a=>({courseId:a.courseId,start:Date.parse(a.start),end:Date.parse(a.end)}));
  const occupied = [
    ...protectedActivities,
    ...state.commitments,
    ...academicDeadlines(state).flatMap(a=>a.start&&a.end?[{start:a.start,end:a.end}]:[])
  ];
  const removeOccupied = (slots: Slot[]) => occupied.reduce((free,a)=>subtract(free,Date.parse(a.start),Date.parse(a.end)),slots);
  const gaps: Slot[] = [];
  const setting = state.profile.classGapStudy;
  if (setting?.enabled && (setting.weekdays?.includes(weekday) ?? manual.length > 0)) {
    const classBlocks = mergeSlots(classes.map(({start,end})=>({start,end})));
    for (let i=1;i<classBlocks.length;i++) {
      const start = classBlocks[i-1].end + CLASS_BUFFER;
      const end = classBlocks[i].start - CLASS_BUFFER;
      if (end-start >= MIN_CLASS_GAP) gaps.push({start,end});
    }
  }
  const derived = removeOccupied(gaps).filter(slot=>slot.end-slot.start>=MIN_CLASS_GAP);
  return {classes, slots:mergeSlots([...removeOccupied(manual), ...derived])};
}
const total = (slots: Slot[]) => slots.reduce((n,s)=>n+(s.end-s.start)/60000,0);
function reserve(slots: Slot[], session: StudySession): Slot[] | null {
  if(session.mode==='timed') {
    const start=Date.parse(session.start), end=Date.parse(session.end);
    if(!slots.some(s=>s.start<=start && s.end>=end) || end-start!==session.durationMinutes*60000) return null;
    return subtract(slots,start,end);
  }
  if(total(slots)<session.durationMinutes) return null;
  return slots; // Flexible minutes are a separate daily capacity reservation.
}

export function priority(state: StudentContext, course: Course, date: string): number {
  const next=state.assessments.filter(a=>a.courseId===course.id && a.gradePercent===null && a.dueDate>=date).sort((a,b)=>a.dueDate.localeCompare(b.dueDate))[0];
  // Each point is explicit: difficulty + confidence deficit + grade gap/10
  // plus up to 6 urgency points and assessment weight/20.
  const gradeGap=!course.details?.gradingMode||course.details.gradingMode==='weighted'?Math.max(0,course.targetGrade-course.currentGrade)/10:0;
  return 1 + course.difficulty + (5-course.confidence) + gradeGap
    + (next ? 6/(1+daysBetween(date,next.dueDate)/7)+next.weightPercent/20 : 0);
}

export function validateSchedule(state: StudentContext, sessions: StudySession[], dates: Set<string>) {
  const ids=new Set<string>();
  for(const s of sessions) {
    if(ids.has(s.id)) throw new ServiceError('INVALID_INPUT','Duplicate session ID.');
    ids.add(s.id);
  }
  for(const date of dates) {
    let {slots}=capacity(state,date); let flexible=0;
    for(const s of sessions.filter(s=>s.date===date && s.status==='completed')) {
      if(s.mode==='timed') slots=subtract(slots,Date.parse(s.start),Date.parse(s.end));
      else if(s.status==='completed') flexible+=s.durationMinutes;
    }
    for(const s of sessions.filter(s=>s.date===date && s.status==='planned').sort((a,b)=>a.mode===b.mode? a.id.localeCompare(b.id):a.mode==='timed'?-1:1)) {
      if(date<state.today || date<state.profile.semesterStart || date>state.profile.semesterEnd || !state.courses.some(c=>c.id===s.courseId) || !Number.isInteger(s.durationMinutes) || s.durationMinutes<=0) throw new ServiceError('INVALID_INPUT','Invalid study allocation.');
      if(s.assessmentId) {
        const a=state.assessments.find(a=>a.id===s.assessmentId && a.courseId===s.courseId);
        if(!a || date>a.dueDate) throw new ServiceError('INVALID_INPUT','Study allocation exceeds its assessment deadline.');
      }
      if(s.mode==='timed' && (localParts(Date.parse(s.start),state.profile.timezone).date!==date || localParts(Date.parse(s.end)-1,state.profile.timezone).date!==date)) throw new ServiceError('INVALID_INPUT','Timed allocation must stay within its local date.');
      const next=reserve(slots,s);
      if(!next) throw new ServiceError('INVALID_INPUT','Study allocations overlap or exceed availability.');
      slots=next;
      if(s.mode==='flexible') flexible+=s.durationMinutes;
    }
    if(flexible>total(slots)) throw new ServiceError('INVALID_INPUT','Flexible allocations exceed remaining capacity.');
  }
}

interface Task { courseId: string; start: string; end: string; remaining: number; assigned: number; score: number; recoveryId?: string }
export function allocate(state: StudentContext, requestedStart: string, requestedEnd: string, intent: import('../../../shared/types').ScheduleIntent = {}) {
  const start=[requestedStart,state.today,state.profile.semesterStart].sort().at(-1)!;
  const end=[requestedEnd,state.profile.semesterEnd].sort()[0];
  if(start>end) return {sessions:state.sessions,unscheduledMinutes:0,outstandingCatchUpMinutes:0};
  const postponeDays = new Set(intent.excludeDates || []);
  const skipCourseDays = new Set((intent.excludeCourseDates || []).map(x => `${x.courseId}:${x.date}`));
  const allowedDay=(courseId:string,date:string)=>{const days=state.goals.find(g=>g.courseId===courseId)?.studyWeekdays;return !days||days.includes((new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1);};
  const moves=new Map((intent.moves||[]).map(move=>[move.sessionId,move]));
  if(moves.size!==(intent.moves||[]).length)throw new ServiceError('INVALID_INPUT','A session cannot be moved twice in one request.');
  const requestedSessions=state.sessions.map(s=>{
    const move=moves.get(s.id);if(!move)return s;
    if(s.status!=='planned'||s.date<state.today)throw new ServiceError('HISTORY_PROTECTED','Only current or future planned sessions can move.');
    const date=localParts(Date.parse(move.start),state.profile.timezone).date;
    if(date<start||date>end||localParts(Date.parse(move.end)-1,state.profile.timezone).date!==date||Date.parse(move.end)-Date.parse(move.start)!==s.durationMinutes*60000)throw new ServiceError('INVALID_INPUT','Move must preserve session minutes and stay on one available day in the planning range.');
    if(s.assessmentId&&state.assessments.some(a=>a.id===s.assessmentId&&a.dueDate<date))throw new ServiceError('INVALID_INPUT','Study cannot move beyond its assessment deadline.');
    return {...s,mode:'timed' as const,date,start:move.start,end:move.end};
  });
  if([...moves.keys()].some(id=>!state.sessions.some(s=>s.id===id)))throw new ServiceError('NOT_FOUND','The study session to move no longer exists.');
  const tasks: Task[]=[];
  const surplus=new Map<string,number>();
  for(const log of state.logs) {
    const session=state.sessions.find(s=>s.id===log.sessionId);
    if(session) surplus.set(session.courseId,(surplus.get(session.courseId)||0)+Math.max(0,log.actualMinutes-session.durationMinutes));
  }
  // Stable recovery IDs make a reported deficit a single obligation, independent
  // of how often preview runs or whether a prior recovery is still planned.
  const recovery = new Map<string,{courseId:string; minutes:number; deadline:string}>();
  const recoveryChunk = Math.max(30, state.profile.preferredSessionMinutes);
  for(const log of state.logs) {
    const s=state.sessions.find(s=>s.id===log.sessionId);
    if(!s) continue;
    const deficit=Math.max(0,s.durationMinutes-log.actualMinutes);
    for(let n=0,left=deficit;left>0;n++,left-=recoveryChunk) recovery.set(uuid(`recovery:${log.id}:${n}`),{courseId:s.courseId,minutes:Math.min(recoveryChunk,left),deadline:s.assessmentId ? state.assessments.find(a=>a.id===s.assessmentId)?.dueDate || end : end});
  }
  // Recovery reports are credited to the original recovery, never new debt.
  for(const [id,r] of recovery) {
    const original=state.logs.find(l=>l.sessionId===id);
    const existing=state.sessions.find(s=>s.id===id);
    if(original || existing?.status==='completed' || existing?.status==='missed') continue;
    if(existing && (existing.date<start || existing.date>end)) continue;
    const used=Math.min(r.minutes,surplus.get(r.courseId)||0);
    surplus.set(r.courseId,(surplus.get(r.courseId)||0)-used);
    const remaining=r.minutes-used;
    if(!remaining) continue;
    const course=state.courses.find(c=>c.id===r.courseId);
    if(course) tasks.push({courseId:r.courseId,start,end:r.deadline<end?r.deadline:end,remaining,assigned:0,score:priority(state,course,start)+3,recoveryId:id});
  }
  // Reconcile earlier weeks too: a surplus already used to reduce a past week's
  // allocations must not be credited again when the simulated date advances.
  const surplusDates=state.logs.filter(l=>{const s=state.sessions.find(s=>s.id===l.sessionId);return s&&l.actualMinutes>s.durationMinutes;}).map(l=>state.sessions.find(s=>s.id===l.sessionId)!.date);
  const firstWeek=week([start,...surplusDates].sort()[0]);
  for(let monday=firstWeek;monday<=end;monday=addDays(monday,7)) {
    const from=monday<start?start:monday, to=addDays(monday,6)>end?end:addDays(monday,6);
    for(const course of [...state.courses].sort((a,b)=>a.id.localeCompare(b.id))) {
      const goal=state.goals.find(g=>g.courseId===course.id)?.weeklyMinutes || 0;
      const score=priority(state,course,from);
      const termFrom=monday<state.profile.semesterStart?state.profile.semesterStart:monday;
      const termTo=addDays(monday,6)>state.profile.semesterEnd?state.profile.semesterEnd:addDays(monday,6);
      if(termTo<start) {
        const historical=state.sessions.filter(s=>s.courseId===course.id&&s.date>=termFrom&&s.date<=termTo&&s.title!=='Catch-up study').reduce((n,s)=>n+s.durationMinutes,0);
        const historicalTarget=Math.ceil(goal*(daysBetween(termFrom,termTo)+1)/7*(1+(priority(state,course,termFrom)-1)/30));
        surplus.set(course.id,Math.max(0,(surplus.get(course.id)||0)-Math.max(0,historicalTarget-historical)));
        continue;
      }
      // In the first week, reserve past planned obligations and completed work;
      // deficits are accounted for once by recovery tasks above.
      const credit=state.sessions.filter(s=>s.courseId===course.id && s.date>=termFrom && s.date<=termTo && s.title!=='Catch-up study' && (s.date<from || s.status!=='planned')).reduce((n,s)=>n+s.durationMinutes,0);
      const target=Math.ceil(goal*(daysBetween(termFrom,termTo)+1)/7*(1+(score-1)/30));
      const rangeShare=(daysBetween(from,to)+1)/(daysBetween(from,termTo)+1);
      const demand=Math.max(0,Math.ceil((target-credit)*rangeShare));
      const extra=Math.min(demand,surplus.get(course.id)||0);
      surplus.set(course.id,(surplus.get(course.id)||0)-extra);
      tasks.push({courseId:course.id,start:from,end:to,remaining:demand-extra,assigned:0,score});
    }
  }
  const outstandingCatchUpMinutes=tasks.filter(t=>t.recoveryId).reduce((n,t)=>n+t.remaining,0);
  const editable=requestedSessions.filter(s=>s.status==='planned' && s.date>=start && s.date<=end);
  const editableIds=new Set(editable.map(s=>s.id));
  const kept=state.sessions.filter(s=>!editableIds.has(s.id));
  const generated: StudySession[]=[];
  for(let date=start;date<=end;date=addDays(date,1)) {
    if (postponeDays.has(date)) continue;
    const day = capacity(state,date);
    let {slots}=day; let flexible=0;
    // Completed work occupies real time even though it is never changed.
    for(const s of kept.filter(s=>s.date===date && s.status!=='missed')) {
      if(s.mode==='timed') slots=subtract(slots,Date.parse(s.start),Date.parse(s.end)); else flexible+=s.durationMinutes;
    }
    const candidates=editable.filter(s=>s.date===date && allowedDay(s.courseId,date) && !skipCourseDays.has(`${s.courseId}:${date}`)).sort((a,b)=>Number(moves.has(b.id))-Number(moves.has(a.id))||(a.mode===b.mode?a.id.localeCompare(b.id):a.mode==='timed'?-1:1));
    for(let s of candidates) {
      const pinned=moves.has(s.id);
      if(!pinned&&s.title!=='Catch-up study' && s.durationMinutes>state.profile.preferredSessionMinutes) continue;
      const task=tasks.find(t=>t.courseId===s.courseId && t.start<=date && t.end>=date && (pinned||t.remaining>=s.durationMinutes) && (t.recoveryId ? t.recoveryId===s.id : !recovery.has(s.id)));
      if(!pinned&&!task || (s.assessmentId && !state.assessments.some(a=>a.id===s.assessmentId && a.dueDate>=date))) continue;
      let next=reserve(slots,s);
      if(!next && s.mode==='timed'&&!pinned) {
        const duration=s.durationMinutes*60000, old=Date.parse(s.start);
        const options=slots.filter(w=>w.end-w.start>=duration).map(w=>Math.max(w.start,Math.min(old,w.end-duration))).sort((a,b)=>Math.abs(a-old)-Math.abs(b-old)||a-b);
        if(options.length) {
          s={...s,start:new Date(options[0]).toISOString(),end:new Date(options[0]+duration).toISOString()};
          next=reserve(slots,s);
        }
      }
      if(!next || total(next)<flexible+(s.mode==='flexible'?s.durationMinutes:0)) {if(pinned)throw new ServiceError('INVALID_INPUT','That requested study slot conflicts with fixed commitments, history or availability.');continue;}
      slots=next; if(s.mode==='flexible') flexible+=s.durationMinutes;
      generated.push(s); if(task){task.remaining=Math.max(0,task.remaining-s.durationMinutes); task.assigned+=s.durationMinutes;}
    }
    const minBlock = Math.min(30, state.profile.preferredSessionMinutes);
    const snapTime = (t: number, lo: number, hi: number, stepMin: number) => {
      const step = stepMin * 60000;
      const snapped = Math.ceil(t / step) * step;
      return snapped <= hi ? Math.max(lo, snapped) : lo;
    };
    const friendlyTitle = (assessment?: { title: string }) => {
      if (!assessment) return 'Concept review';
      if (/midterm/i.test(assessment.title)) return 'Midterm review';
      if (/final/i.test(assessment.title)) return 'Exam preparation';
      if (/quiz/i.test(assessment.title)) return `${assessment.title} review`;
      if (/assignment|lab|project/i.test(assessment.title)) return `${assessment.title} work`;
      return assessment.title;
    };
    while(total(slots)>flexible) {
      const task=tasks.filter(t=>t.start<=date && t.end>=date && t.remaining>0 && allowedDay(t.courseId,date) && !skipCourseDays.has(`${t.courseId}:${date}`) && (!t.recoveryId || (t.remaining<=total(slots)-flexible && !generated.some(s=>s.id===t.recoveryId)))).sort((a,b)=>b.score/(1+b.assigned/state.profile.preferredSessionMinutes)-a.score/(1+a.assigned/state.profile.preferredSessionMinutes) || a.courseId.localeCompare(b.courseId) || (a.recoveryId||'').localeCompare(b.recoveryId||''))[0];
      if(!task) break;
      const capLeft = total(slots) - flexible;
      let desired: number;
      if (task.recoveryId) {
        desired = task.remaining;
      } else {
        const pref = state.profile.preferredSessionMinutes;
        // Avoid leaving awkward <30m micro-remainders: split evenly into two balanced blocks when just over pref.
        if (task.remaining > pref && task.remaining - pref < minBlock && task.remaining <= pref * 2) {
          desired = Math.min(capLeft, Math.ceil(task.remaining / 10) * 5);
        } else {
          desired = Math.min(task.remaining, pref, capLeft);
        }
      }

      const upcomingAssessments = state.assessments
        .filter(a=>a.courseId===task.courseId && a.gradePercent===null && a.dueDate>=date)
        .sort((a,b)=>a.dueDate.localeCompare(b.dueDate)||a.id.localeCompare(b.id));
      const sameDayTimed = upcomingAssessments[0]?.dueDate === date && upcomingAssessments[0]?.start
        ? Date.parse(upcomingAssessments[0].start)
        : null;
      const preferred=state.profile.studyPreference==='morning'?9:state.profile.studyPreference==='afternoon'?14:18;
      const preferredTime=instant(date,preferred*60,state.profile.timezone);
      const dayTimedCount = generated.filter(g => g.date === date && g.mode === 'timed').length;
      const breakPad = dayTimedCount > 0 && capLeft - desired >= 30 ? 15 * 60000 : 0;
      const reviewAnchors = !generated.some(g=>g.date===date&&g.courseId===task.courseId) && !task.recoveryId
        ? day.classes.filter(a=>a.courseId===task.courseId).map(a=>a.end)
        : [];
      const ordered=slots
        .filter(s => (s.end - s.start) / 60000 >= desired)
        .flatMap(s => {
          const lo = s.start + (s.end - s.start >= desired * 60000 + breakPad ? breakPad : 0);
          const hi = s.end - desired * 60000;
          const preferredStart = snapTime(Math.max(lo,Math.min(preferredTime,hi)),lo,hi,15);
          const option = (start: number, nearClass: boolean) => ({
            start, nearClass,
            beforeExam: sameDayTimed !== null && start + desired * MINUTE <= sameDayTimed ? 0 : 1
          });
          const nearby = reviewAnchors.flatMap(end=>{
            const first = Math.max(lo,end+CLASS_BUFFER);
            const last = Math.min(hi,end+CLASS_REVIEW_WINDOW);
            return first<=last ? [option(snapTime(first,first,last,15),true)] : [];
          });
          return [option(preferredStart,false), ...nearby];
        })
        .sort((a,b)=>a.beforeExam - b.beforeExam || Number(b.nearClass)-Number(a.nearClass) || Math.abs(a.start-preferredTime)-Math.abs(b.start-preferredTime) || a.start-b.start);
      const slot=ordered[0];
      const assessment = (sameDayTimed !== null && slot && slot.start >= sameDayTimed)
        ? upcomingAssessments.find(a => !a.start || a.dueDate > date || Date.parse(a.start) >= slot.start + desired * 60000)
        : upcomingAssessments[0];
      const id=task.recoveryId || uuid(`plan:${task.courseId}:${date}:${generated.filter(s=>s.courseId===task.courseId && s.date===date).length}`);
      // Never reuse a protected ID when regenerating an already reported plan.
      let unique=id; for(let i=1;kept.some(s=>s.id===unique)||generated.some(s=>s.id===unique);i++) unique=uuid(`${id}:${i}`);
      const base={id:unique,courseId:task.courseId,assessmentId:assessment?.id,date,durationMinutes:desired,status:'planned' as const,title:task.recoveryId?'Catch-up study':friendlyTitle(assessment)};
      if(slot) { generated.push({...base,mode:'timed',start:new Date(slot.start).toISOString(),end:new Date(slot.start+desired*60000).toISOString()}); slots=subtract(slots,slot.start,slot.start+desired*60000); }
      else { generated.push({...base,mode:'flexible'}); flexible+=desired; }
      task.remaining-=desired; task.assigned+=desired;
    }
  }
  if([...moves.keys()].some(id=>!generated.some(s=>s.id===id)))throw new ServiceError('INVALID_INPUT','The requested move conflicts with excluded dates or course constraints.');
  return {sessions:[...kept,...generated],unscheduledMinutes:tasks.reduce((n,t)=>n+t.remaining,0),outstandingCatchUpMinutes};
}

