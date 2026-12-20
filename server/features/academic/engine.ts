import { createHash } from 'node:crypto';
import type { ScheduleIntent, StudentContext, StudyPurpose, StudySession } from '../../../shared/types';
import { instant, localParts } from '../../../shared/calendarTime';
import { academicDeadlines, calendarDay as addDays, calendarWeekday } from '../../../shared/academicCalendar';
import { sustainableDay, weekBudget, studyCapacity as capacity, subtract, CLASS_BUFFER } from '../../../shared/studyCapacity';
import { defaultStudyWorkload, provisionalStudy, studyPurpose } from '../../../shared/studyWorkload';
import { ServiceError } from '../../core/errors';
import { workloadModel } from './workloadEstimate';
import { reservationCheck } from './workloadForecast';
import { daysBetween, earlierDate, laterDate, studyDemand, type StudyTask } from './studyDemand';
import { naturalStudyTitle } from './studyBlocks';

export { addDays, instant };
export { priority } from './studyDemand';

const MINUTE = 60_000;
const week = (date: string) => addDays(date, 1 - calendarWeekday(date));
const total = (slots: Slot[]) => slots.reduce((n,s) => n + (s.end-s.start)/MINUTE, 0);
const uuid = (key: string) => {
  const h = createHash('sha256').update(key).digest('hex');
  return [h.slice(0,8), h.slice(8,12), '5'+h.slice(13,16), 'a'+h.slice(17,20), h.slice(20,32)].join('-');
};

type Slot = ReturnType<typeof capacity>['slots'][number];
type Timed = Extract<StudySession,{mode:'timed'}>;
type Workload = typeof defaultStudyWorkload & { flexiblePlan?: boolean; breakRule?: 'none' | 'minimum' };
type Day = {
  date: string; weekday: number; midnight: number; cutoff: number; preferred: number;
  workShift: boolean; provisional: boolean;
  capacity: ReturnType<typeof capacity>; fixed: Slot[]; slots: Slot[];
  limit: number; used: number; flexible: number; timed: {start: number; end: number; durationMinutes:number; courseId:string}[];
  sessions: StudySession[]; existing: StudySession[]; freeByBreak: Map<string,Slot[]>;
};
type Candidate = { day: Day; duration: number; score: number; start?: number; existing?: StudySession; purpose: StudyPurpose };

const fits = (slots: Slot[], start: number, end: number) => slots.some(s => s.start <= start && s.end >= end);
const atDeadline = (session: StudySession, assessment: NonNullable<StudyTask['assessment']>) =>
  (!!assessment.workload?.releaseDate && session.date<assessment.workload.releaseDate) || session.date > assessment.dueDate || (session.date === assessment.dueDate && !!assessment.start &&
    (session.mode === 'flexible' || Date.parse(session.end) > Date.parse(assessment.start)));
const breakAfter = (duration: number, rule: Workload) =>
  (rule.breakRule === 'none' ? 0 : rule.breakRule === 'minimum' ? rule.minimumBreak
    : Math.max(rule.minimumBreak, duration <= 25 ? 5 : duration <= 60 ? 10 : 20)) * MINUTE;
const studySlots = (day: Day, deadline = Infinity) => day.slots
  .map(slot => ({start: slot.start, end: Math.min(slot.end, day.cutoff, deadline)}))
  .filter(slot => slot.start < slot.end);
const dayMinutes = (day: Day) => Math.floor(total(studySlots(day)));
function fitFlexibleWork(slots: Slot[], durations: number[], reportedMinutes: number) {
  const capacities = slots.map(slot => Math.floor((slot.end-slot.start)/MINUTE));
  if (durations.reduce((sum, minutes) => sum+minutes, reportedMinutes) > capacities.reduce((sum, minutes) => sum+minutes,0)) return false;
  if (capacities.length <= 1) return true;
  // Pack the longer periods first and use the smallest available fitting window.
  // These placements only test feasibility. The student's day plan stays untimed.
  return [...durations].sort((a,b)=>b-a).every(duration => {
    const index = capacities.reduce((best,minutes,i)=>minutes >= duration &&
      (best < 0 || minutes < capacities[best]) ? i : best,-1);
    if (index < 0) return false;
    capacities[index] -= duration;
    return true;
  });
}
function flexibleFits(day: Day, extra?: number, slots = studySlots(day)) {
  const durations = day.sessions.flatMap(session =>
    session.mode === 'flexible' && session.status === 'planned' ? [session.durationMinutes] : []);
  const reported = day.flexible - durations.reduce((sum,minutes)=>sum+minutes,0);
  if (extra !== undefined) durations.push(extra);
  return fitFlexibleWork(slots,durations,reported);
}

export function validateSchedule(state: StudentContext, sessions: StudySession[], dates: Set<string>) {
  const deadlines=new Map(academicDeadlines(state).map(a=>[a.id,a]));
  if (new Set(sessions.map(s => s.id)).size !== sessions.length) {
    throw new ServiceError('INVALID_INPUT', 'Duplicate session ID.');
  }
  for (const date of dates) {
    let {slots, occupied} = capacity(state,date);
    let reported = 0;
    const flexible: number[] = [];
    const timedBlocks: {start:number;end:number}[] = [];
    for (const s of sessions.filter(s => s.date === date && s.status !== 'missed')) {
      if (s.status === 'completed') {
        if (s.mode === 'timed') {
          const st = Date.parse(s.start), en = Date.parse(s.end);
          slots = subtract(slots,st,en);
          timedBlocks.push({start:st,end:en});
        }
        else reported += state.logs.find(log=>log.sessionId===s.id)?.actualMinutes ?? s.durationMinutes;
      }
    }
    for (const s of sessions.filter(s => s.date === date && s.status === 'planned')) {
      const isGeneral = s.blockKind === 'general';
      if (date < state.today || date < state.profile.semesterStart || date > state.profile.semesterEnd ||
          (!isGeneral && !state.courses.some(c => c.id === s.courseId)) || !Number.isInteger(s.durationMinutes) || s.durationMinutes <= 0) {
        throw new ServiceError('INVALID_INPUT', 'Invalid study allocation.');
      }
      if (s.assessmentId) {
        const a = deadlines.get(s.assessmentId);
        if (!a || a.courseId!==s.courseId || atDeadline(s,a)) throw new ServiceError('INVALID_INPUT','Study allocation exceeds its assessment deadline.');
      }
      if (s.mode === 'flexible') { flexible.push(s.durationMinutes); continue; }
      const start = Date.parse(s.start), end = Date.parse(s.end);
      if (end-start !== s.durationMinutes*MINUTE || localParts(start,state.profile.timezone).date !== date ||
          localParts(end-1,state.profile.timezone).date !== date) {
        throw new ServiceError('INVALID_INPUT','Timed allocation must stay within its local date and preserve its duration.');
      }
      const studentBlock = s.blockKind === 'general' || s.blockKind === 'dedicated';
      if (studentBlock) {
        if (occupied.some(o => start < o.end && end > o.start) || timedBlocks.some(b => start < b.end && end > b.start)) {
          throw new ServiceError('INVALID_INPUT','Study allocations overlap a fixed event or another study block.');
        }
      } else if (!fits(slots,start,end)) {
        throw new ServiceError('INVALID_INPUT','Study allocations overlap or exceed availability.');
      }
      slots = subtract(slots,start,end);
      timedBlocks.push({start,end});
    }
    if (flexible.length && !fitFlexibleWork(slots,flexible,reported)) {
      throw new ServiceError('INVALID_INPUT','Flexible allocations exceed remaining capacity.');
    }
  }
}

function makeDay(state: StudentContext, date: string, rule: Workload, existing: StudySession[], kept: StudySession[], actual: Map<string, number>): Day {
  const weekday = calendarWeekday(date), zone = state.profile.timezone;
  const {midnight,dayEnd,cutoff,available,fixed,limit} = sustainableDay(state,date,rule);
  const preferred = instant(date, state.profile.studyPreference === 'morning' ? 600 : state.profile.studyPreference === 'afternoon' ? 870 : 1110, zone);
  const day: Day = { date, weekday, midnight, cutoff, preferred, capacity: available, fixed, slots: available.slots,
    used: 0, flexible: 0, timed: [], sessions: [], existing, limit, freeByBreak:new Map(),
    provisional:provisionalStudy(state.profile,date),workShift:state.commitments.some(c=>c.category==='work'&&Date.parse(c.start)<dayEnd&&Date.parse(c.end)>midnight) };
  for (const session of kept) {
    const spent = actual.get(session.id) ?? session.durationMinutes;
    if (session.status !== 'missed') reserve(day,session,spent);
  }
  return day;
}

function reserve(day: Day, session: StudySession, spent = session.durationMinutes) {
  day.sessions.push(session);
  day.used += spent;
  if (session.mode === 'timed') {
    const start = Date.parse(session.start), end = Date.parse(session.end);
    day.slots = subtract(day.slots,start,end);
    day.freeByBreak.clear();
    day.timed.push({start,end,durationMinutes:session.durationMinutes,courseId:session.courseId});
  } else day.flexible += spent;
}

function reserveMove(state: StudentContext, day: Day | undefined, session: Timed, allowed: boolean) {
  const start = Date.parse(session.start), end = Date.parse(session.end);
  const assessment = academicDeadlines(state).find(a => a.id === session.assessmentId && a.courseId === session.courseId);
  if (!day || !allowed || end > day.cutoff || !fits(day.slots,start,end) ||
      (assessment && atDeadline(session,assessment)) ||
      !flexibleFits(day,undefined,subtract(studySlots(day),start,end))) {
    throw new ServiceError('INVALID_INPUT','That move conflicts with availability, protected time or an assessment deadline.');
  }
  reserve(day,session);
}

function availableSlots(day: Day, duration: number, deadline: number, rule: Workload) {
  const padding = breakAfter(duration,rule);
  const key=padding+':'+deadline, cached=day.freeByBreak.get(key);
  if(cached)return cached;
  const base = studySlots(day, deadline);
  if (rule.breakRule === 'none') return base;
  // The existing class buffer is part of study capacity. A student-set minimum
  // applies between timed study sessions.
  const afterFixed = rule.breakRule === 'minimum' ? base
    : day.fixed.reduce((slots,s) => subtract(slots,s.start-padding,s.end+5*MINUTE),base);
  const free=day.timed.reduce((slots,s) => subtract(slots,s.start-padding,s.end+breakAfter(s.durationMinutes,rule)),afterFixed);
  day.freeByBreak.set(key,free);
  return free;
}

function purposeFor(task: StudyTask, nearLecture: boolean, encounters: string[], recentReading: boolean): StudyPurpose {
  if (task.purpose) return task.purpose;
  if (nearLecture) return 'lecture-review';
  if (!encounters.length && recentReading) return 'reading';
  return encounters.length >= 2 ? 'cumulative-review' : 'active-recall';
}

function bestPlacement(task: StudyTask, days: Day[], limit: number, minimum: number, preferredLength: number,
  rule: Workload, encounters: string[], seenStarts: Map<number,number>, recentReading: boolean, avoidNewDate?: string) {
  let best: Candidate | undefined;
  for (const day of days) {
    const available = Math.min(limit, day.limit-day.used, dayMinutes(day)-day.flexible, task.remaining);
    if (day.date < task.start || day.date > task.end || available < minimum) continue;
    const sameCourse = day.sessions.filter(s => s.courseId === task.courseId).length;
    const sameTask = task.assessment ? day.sessions.some(s => s.assessmentId === task.assessment?.id) : sameCourse > 0;
    const nearDays = encounters.filter(date => Math.abs(daysBetween(date,day.date)) === 1).length;
    const deadline = task.assessment?.dueDate === day.date && task.assessment.start ? Date.parse(task.assessment.start) : Infinity;
    const classWindows = day.capacity.classes.filter(c => c.courseId === task.courseId);
    const classEnds = classWindows.map(c => c.end);
    const classStarts = classWindows.map(c => c.start);
    const weekend = day.weekday >= 6;
    const allocatedHere = day.sessions.filter(s=>s.assessmentId===task.assessment?.id && s.status==='planned').reduce((n,s)=>n+s.durationMinutes,0);
    const forecastRoom = (task.forecastDays?.[day.date]??0)-allocatedHere;
    const pace=task.assessment?.workload?.pacing;
    const position=daysBetween(task.start,day.date)/Math.max(1,daysBetween(task.start,task.end));
    const dayScore = task.score + (forecastRoom>=minimum ? 9 : 0)
      + (pace==='early' ? -6*position : pace==='late' ? 6*position : 0)
      - (task.assessment?.workload?.finishDaysEarly && day.date>addDays(task.assessment.dueDate,-task.assessment.workload.finishDaysEarly) ? 18 : 0) - task.placed/55 - 8*day.used/Math.max(1,day.limit) - (sameTask ? 12 : sameCourse ? 5 : 0)
      - Math.min(3,nearDays) - (sameCourse === 0 && day.sessions.length > 1 ? 1.5 : 0)
      + (weekend ? (rule.preferWeekends ? 6 : task.assessment ? -9 : -17) - (day.workShift ? 5 : 0) : 0)
      - (day.provisional ? 3 : 0)
      + (day.sessions.length && !sameTask ? 2 : 0)
      + (task.assessment ? Math.max(0,2-.4*daysBetween(task.start,day.date)) : 0);
    const consider = (duration: number, purpose: StudyPurpose, start?: number, existing?: StudySession) => {
      if (start !== undefined && day.flexible &&
          !flexibleFits(day,undefined,subtract(studySlots(day),start,start+duration*MINUTE))) return;
      const clock = start === undefined ? 0 : Math.round((start-day.midnight)/MINUTE/15);
      const end = start === undefined ? 0 : start+duration*MINUTE;
      const gap = start !== undefined && day.capacity.derived.some(s=>s.start<=start && s.end>=end);
      const switching = start !== undefined && day.timed.some(s=>s.courseId!==task.courseId &&
        Math.min(Math.abs(s.end-start),Math.abs(s.start-end))<30*MINUTE);
      const afterLecture = purpose === 'lecture-review';
      const nearRelevantClass = start !== undefined && !afterLecture
        ? (classEnds.some(classEnd => start >= classEnd + CLASS_BUFFER && start <= classEnd + 90 * MINUTE)
          ? 2.2
          : classStarts.some(classStart => end <= classStart - CLASS_BUFFER && end >= classStart - 90 * MINUTE)
            ? 1.4
            : 0)
        : 0;
      const preference = start === undefined ? -1 : -Math.min(3, Math.max(0, Math.abs(start-day.preferred)/MINUTE-75)/85);
      let fragmentation = 0;
      if (start !== undefined) {
        const host = day.slots.find(s => s.start <= start && s.end >= end);
        if (host) {
          const leftGap = (start - host.start) / MINUTE;
          const rightGap = (Math.min(host.end, day.cutoff) - end) / MINUTE;
          if (leftGap > 0 && leftGap < minimum) fragmentation += 2.5;
          if (rightGap > 0 && rightGap < minimum) fragmentation += 2.5;
        }
      }
      const exact = existing?.mode === 'flexible' || (existing?.mode === 'timed' && Date.parse(existing.start) === start);
      const continuity = exact ? 22 : existing?.mode === 'timed'
        ? 3 - Math.min(3,Math.abs(Date.parse(existing.start)-(start ?? 0))/(20*MINUTE)) : 0;
      const stubPenalty = task.remaining - duration > 0 && task.remaining - duration < minimum ? 6 : 0;
      const score = dayScore + continuity + (gap ? 2.0 : 0) + (afterLecture ? 3.5 : 0) + nearRelevantClass + preference - fragmentation - stubPenalty +
        (task.assessment ? duration/12 : Math.min(3,duration/12)) - (switching ? 1.5 : 0) - Math.min(2.5, (seenStarts.get(clock)||0)*.75);
      if (!best || score > best.score) best = {day,duration,purpose,start,existing,score};
    };

    for (const existing of day.existing) {
      if ((rule.flexiblePlan !== undefined && (existing.mode === 'flexible') !== rule.flexiblePlan) ||
          existing.courseId !== task.courseId || existing.assessmentId !== task.assessment?.id ||
          existing.title === 'Catch-up study' || existing.durationMinutes > Math.min(available,preferredLength) ||
          existing.durationMinutes < minimum) continue;
      const duration = existing.durationMinutes;
      const purpose = existing.purpose || purposeFor(task,false,encounters,recentReading);
      const slots = availableSlots(day,duration,deadline,rule);
      if (existing.mode === 'flexible') {
        if (deadline === Infinity && flexibleFits(day,duration)) {
          consider(duration,purpose,undefined,existing);
        }
      } else {
        const old = Date.parse(existing.start);
        for (const s of slots) if (s.end-s.start >= duration*MINUTE) {
          consider(duration,purpose,Math.max(s.start,Math.min(old,s.end-duration*MINUTE)),existing);
        }
      }
    }

    if (day.date === avoidNewDate || (rule.flexiblePlan && deadline !== Infinity)) continue;
    const base = purposeFor(task,false,encounters,recentReading);
    const purposes: StudyPurpose[] = !task.assessment && !sameCourse && classEnds.length ? ['lecture-review',base] : [base];
    for (const purpose of new Set(purposes)) {
      const desired = Math.min(available, preferredLength, studyPurpose[purpose].minutes);
      // Consolidate a small remainder when the preferred length allows it.
      const preferred = task.remaining > desired && task.remaining-desired < minimum
        ? Math.min(available,preferredLength,task.remaining) : desired;
      const smallestRemainder = task.remaining-preferred;
      const largest = smallestRemainder>0 && smallestRemainder<minimum && task.remaining>=2*minimum
        ? task.remaining-minimum : preferred;
      const lengths = new Set([largest, Math.floor((largest-1)/5)*5, Math.max(minimum,Math.floor(largest*.65/5)*5), minimum]);
      const maxFit = Math.min(available, preferredLength);
      if (rule.flexiblePlan) {
        for (const slot of studySlots(day)) lengths.add(Math.min(largest,Math.floor((slot.end-slot.start)/MINUTE)));
      } else {
        for (const slot of availableSlots(day,minimum,deadline,rule)) {
          const slotMin = Math.floor((slot.end-slot.start)/MINUTE);
          const fit = Math.min(largest, slotMin);
          if (fit >= minimum) lengths.add(fit);
          if (slotMin > largest && slotMin <= maxFit && slotMin - largest < minimum) {
            lengths.add(slotMin);
          }
        }
      }
      for (const rawDuration of lengths) {
        let duration = rawDuration;
        if (task.remaining - duration > 0 && task.remaining - duration < minimum && task.remaining >= 2 * minimum) {
          duration = task.remaining - minimum;
        }
        if (duration < minimum || duration > maxFit) continue;
        if (rule.flexiblePlan) {
          if (flexibleFits(day,duration)) consider(duration, purpose);
          continue;
        }
        for (const s of availableSlots(day,duration,deadline,rule)) {
          const first = purpose === 'lecture-review' ? classEnds.map(end => Math.max(s.start,end+CLASS_BUFFER)) : [s.start];
          for (const lo of first) {
            const hi = Math.min(s.end-duration*MINUTE,purpose === 'lecture-review' ? lo+75*MINUTE : Infinity);
            if (lo > hi || (purpose === 'lecture-review' && !classEnds.some(end=>lo>=end+CLASS_BUFFER && lo<=end+90*MINUTE))) continue;
            const clamp = (time: number) => Math.max(lo,Math.min(time,hi));
            const options = purpose === 'lecture-review' ? [lo] : [lo,hi,clamp(day.preferred),
              clamp(day.preferred-45*MINUTE),clamp(day.preferred+45*MINUTE),Math.min(hi,lo+30*MINUTE)];
            for (const start of new Set(options)) consider(duration,purpose,start);
          }
        }
      }
    }
  }
  return best;
}

export function allocate(state: StudentContext, requestedStart: string, requestedEnd: string, intent: ScheduleIntent = {}, repairDates?: ReadonlySet<string>) {
  const start = laterDate(laterDate(requestedStart,state.today),state.profile.semesterStart);
  const end = earlierDate(requestedEnd,state.profile.semesterEnd);
  const empty = { sessions: state.sessions, unscheduledMinutes: 0, studyShortfalls: [], studyLimitException: false };
  if (start > end) return empty;

  const settings = state.profile.studyPlanning;
  const rule: Workload = {...(state.profile.studyWorkload ?? defaultStudyWorkload),
    ...(settings && {flexiblePlan: settings.mode !== 'timed', breakRule: settings.requireBreaks ? 'minimum' : 'none'})};
  const minimum = Math.min(15,state.profile.preferredSessionMinutes);
  const excludedDates = new Set(intent.excludeDates);
  const excludedCourses = new Set(intent.excludeCourseDates?.map(x => x.courseId+':'+x.date));
  const goalDays = new Map(state.goals.map(g=>[g.courseId,g.studyWeekdays]));
  const allowedDate = (date: string, weekday: number) => !excludedDates.has(date) && !rule.restDays.includes(weekday);
  const allowed = (courseId: string, date: string, weekday = calendarWeekday(date)) =>
    allowedDate(date,weekday) && (goalDays.get(courseId)?.includes(weekday) ?? true) && !excludedCourses.has(courseId+':'+date);
  const editable = state.sessions.filter(s=>s.status==='planned' && s.date>=start && s.date<=end);
  const editableById = new Map(editable.map(s=>[s.id,s]));
  const kept = state.sessions.filter(s=>!editableById.has(s.id));
  const actual = new Map(state.logs.map(l=>[l.sessionId,l.actualMinutes]));
  const byDate = (list: StudySession[]) => {
    const dates = new Map<string,StudySession[]>();
    for (const s of list) {
      if (!dates.has(s.date)) dates.set(s.date,[]);
      dates.get(s.date)!.push(s);
    }
    return dates;
  };
  const keptDates = byDate(kept), editableDates = byDate(editable);
  const days = new Map<string,Day>();
  for (let date=start; date<=end; date=addDays(date,1)) {
    if (allowedDate(date,calendarWeekday(date))) days.set(date,makeDay(state,date,rule,editableDates.get(date) || [],keptDates.get(date) || [],actual));
  }

  const pinned: StudySession[] = [];
  const explicitTimed: Timed[] = [];
  const pinnedIds = new Set<string>();
  for (const move of intent.moves || []) {
    const original = editableById.get(move.sessionId);
    if (pinnedIds.has(move.sessionId)) throw new ServiceError('INVALID_INPUT','A session cannot be moved twice in one request.');
    if (!original) {
      if (state.sessions.some(s=>s.id===move.sessionId)) throw new ServiceError('HISTORY_PROTECTED','Only current or future planned sessions in the planning range can move.');
      throw new ServiceError('NOT_FOUND','The study session to move no longer exists.');
    }
    const date = localParts(Date.parse(move.start),state.profile.timezone).date;
    if (Date.parse(move.end)-Date.parse(move.start) !== original.durationMinutes*MINUTE ||
        localParts(Date.parse(move.end)-1,state.profile.timezone).date !== date) {
      throw new ServiceError('INVALID_INPUT','Move must preserve session minutes and stay on one local day.');
    }
    const session: Timed = {...original,mode:'timed',date,start:move.start,end:move.end,
      ...(settings && {reserved: true})};
    reserveMove(state,days.get(date),session,allowed(session.courseId,date));
    pinned.push(session);
    explicitTimed.push(session);
    pinnedIds.add(session.id);
  }
  if (intent.postpone) {
    const {sessionId, date} = intent.postpone;
    const original = editableById.get(sessionId);
    const day = days.get(date);
    const assessment = academicDeadlines(state).find(item => item.id === original?.assessmentId);
    if (!original || original.mode !== 'flexible' || !original.assessmentId || pinnedIds.has(sessionId) ||
        date <= original.date || !day || !allowed(original.courseId,date)) {
      throw new ServiceError('INVALID_INPUT','Choose a later available day for this recommendation.');
    }
    const session = {...original,date,postponements:(original.postponements ?? 0)+1};
    if ((assessment && atDeadline(session,assessment)) || day.limit-day.used < session.durationMinutes ||
        !flexibleFits(day,session.durationMinutes)) {
      throw new ServiceError('INVALID_INPUT','That day cannot fit this work before its deadline.');
    }
    reserve(day,session);
    pinned.push(session);
    pinnedIds.add(session.id);
  }
  if (settings && !repairDates) {
    // Older explicit moves already have a durable record in applied proposals.
    const isReserved = reservationCheck(state);
    const model = workloadModel(state);
    const deadlines = new Map(model.deadlines.map(a => [a.id,a]));
    for (const session of editable) {
      if (session.mode !== 'timed' || pinnedIds.has(session.id)) continue;
      if (!isReserved(session) && !session.userPlaced) continue;
      const day = days.get(session.date);
      const start = Date.parse(session.start), end = Date.parse(session.end);
      if (session.blockKind === 'general') {
        if (!day || day.capacity.occupied.some(o => start < o.end && end > o.start)) continue;
        reserve(day, session);
        pinned.push(session);
        pinnedIds.add(session.id);
        continue;
      }
      const assessment = session.assessmentId ? deadlines.get(session.assessmentId) : undefined;
      if (assessment && model.estimate(assessment).remaining===0) continue;
      if (!day || !allowed(session.courseId,session.date) || (assessment && atDeadline(session,assessment))) continue;
      const fitsSlot = session.blockKind === 'dedicated' || session.userPlaced
        ? !day.capacity.occupied.some(o => start < o.end && end > o.start)
        : end<=day.cutoff && fits(day.slots,start,end) && flexibleFits(day,undefined,subtract(studySlots(day),start,end));
      if (!fitsSlot) continue;
      reserve(day,session);
      pinned.push(session);
      pinnedIds.add(session.id);
    }
  }
  for (const day of days.values()) day.existing = day.existing.filter(s=>!pinnedIds.has(s.id)).sort((a,b)=>a.id.localeCompare(b.id));

  if (repairDates) {
    const retained = [...kept,...pinned];
    const displaced: StudySession[] = [];
    const byId = new Map(academicDeadlines(state).map(a=>[a.id,a]));
    for (const session of editable.filter(s=>!pinnedIds.has(s.id)).sort((a,b)=>a.date.localeCompare(b.date) ||
      Number(a.mode==='flexible')-Number(b.mode==='flexible'))) {
      const day = days.get(session.date);
      const assessment = session.assessmentId ? byId.get(session.assessmentId) : undefined;
      const starts = session.mode==='timed' ? Date.parse(session.start) : 0;
      const ends = session.mode==='timed' ? Date.parse(session.end) : 0;
      const valid = day && allowed(session.courseId,session.date) && (!assessment || !atDeadline(session,assessment)) &&
        (session.mode==='flexible' ? flexibleFits(day,session.durationMinutes) :
          ends<=day.cutoff && fits(day.slots,starts,ends) && flexibleFits(day,undefined,subtract(studySlots(day),starts,ends)));
      if (!valid && repairDates.has(session.date)) { displaced.push(session); continue; }
      if (day) reserve(day,session);
      retained.push(session);
    }
    const shortfalls = new Map<string,number>();
    for (const session of displaced.sort((a,b)=>Number(!!b.assessmentId)-Number(!!a.assessmentId))) {
      const assessment = session.assessmentId ? byId.get(session.assessmentId) : undefined;
      const from = laterDate(laterDate(start,week(session.date)),assessment?.workload?.releaseDate??start);
      const to = earlierDate(addDays(week(session.date),6),assessment?.dueDate ?? end);
      const task: StudyTask = {courseId:session.courseId,assessment,purpose:session.purpose==='lecture-review'?'active-recall':session.purpose,start:from,end:to,
        remaining:session.durationMinutes,placed:0,score:0};
      const monday=week(session.date), sunday=addDays(monday,6);
      const used = [...days.values()].filter(d=>d.date>=monday&&d.date<=sunday).reduce((n,d)=>n+d.used,0) +
        retained.filter(s=>s.date>=monday&&s.date<=sunday&&!days.has(s.date)&&s.status!=='missed'&&(s.status==='completed'||s.date>=state.today))
          .reduce((n,s)=>n+(actual.get(s.id)??s.durationMinutes),0);
      const eligible = [...days.values()].filter(day=>day.date>=from&&day.date<=to&&allowed(task.courseId,day.date))
        .map(day=>({...day,existing:[],freeByBreak:new Map<string,Slot[]>()}));
      const place = bestPlacement(task,eligible,rule.weeklyMinutes-used,session.durationMinutes,session.durationMinutes,
        {...rule,flexiblePlan: session.mode === 'flexible'},[],new Map(),false,
        intent.postpone ? intent.postpone.date : undefined);
      if (place) {
        const {day, start: at} = place;
        const moved: StudySession = at === undefined
          ? {...session,mode:'flexible',date:day.date}
          : {...session,mode:'timed',date:day.date,start:new Date(at).toISOString(),
            end:new Date(at+place.duration*MINUTE).toISOString()};
        reserve(days.get(moved.date)!,moved);
        retained.push(moved);
      } else if (assessment) shortfalls.set(assessment.id,(shortfalls.get(assessment.id)??0)+session.durationMinutes);
    }
    const studyShortfalls = [...shortfalls].map(([assessmentId,minutes])=>({assessmentId,minutes}));
    const studyLimitException = explicitTimed.some(session=>{
      const day = days.get(session.date)!;
      const start = Date.parse(session.start), end = Date.parse(session.end);
      const others = day.timed.filter(s=>s.start!==start||s.end!==end);
      const monday=week(session.date), sunday=addDays(monday,6);
      const weekly = retained.filter(s=>s.date>=monday&&s.date<=sunday&&s.status!=='missed'&&(s.status==='completed'||s.date>=state.today))
        .reduce((n,s)=>n+(actual.get(s.id)??s.durationMinutes),0);
      const budget = Math.floor(rule.weeklyMinutes*(daysBetween(laterDate(monday,state.profile.semesterStart),earlierDate(sunday,state.profile.semesterEnd))+1)/7);
      return day.used>day.limit||weekly>budget||(!rule.breakRule && day.fixed.some(s=>(s.end<=start&&start-s.end<5*MINUTE)||(s.start>=end&&s.start-end<breakAfter(session.durationMinutes,rule))))||
        others.some(s=>(s.end<=start&&start-s.end<breakAfter(s.durationMinutes,rule))||(s.start>=end&&s.start-end<breakAfter(session.durationMinutes,rule)));
    });
    return {sessions:retained,studyShortfalls,unscheduledMinutes:studyShortfalls.reduce((n,row)=>n+row.minutes,0),studyLimitException};
  }

  const demand = studyDemand(state,start,end,[...kept,...pinned],minimum);
  const plausibleDays = new Set([...days.values()].filter(d=>d.limit-d.used>=minimum &&
    d.slots.some(s=>Math.min(s.end,d.cutoff)-s.start>=minimum*MINUTE)).map(d=>d.date));
  const generated: StudySession[] = [...pinned];
  const occupiedIds = new Set([...kept,...editable].map(s=>s.id));
  const usedIds = new Set(pinnedIds);
  const lastEncounters = new Map<string,string[]>();
  for (const s of kept) if (s.date < start && s.date >= addDays(start,-7) && s.status === 'completed') {
    const dates = lastEncounters.get(s.courseId) || [];
    if (!dates.includes(s.date)) lastEncounters.set(s.courseId,[...dates,s.date]);
  }
  const reading = new Set((state.academicActivities || []).filter(a=>a.kind==='reading' && !a.optional).map(a=>a.courseId));
  let studyLimitException = explicitTimed.some(moved=>{
    const day=days.get(moved.date)!;
    const start=Date.parse(moved.start), finish=Date.parse(moved.end);
    const padding=breakAfter(moved.durationMinutes,rule);
    return (!rule.breakRule && day.fixed.some(s=>(s.end<=start && start-s.end<5*MINUTE) || (s.start>=finish && s.start-finish<padding))) ||
      day.timed.some(s=>(s.end<=start && start-s.end<breakAfter(s.durationMinutes,rule)) ||
        (s.start>=finish && s.start-finish<padding));
  });
  for (let monday=week(start); monday<=end; monday=addDays(monday,7)) {
    const termFrom = laterDate(monday,state.profile.semesterStart);
    const termTo = earlierDate(addDays(monday,6),state.profile.semesterEnd);
    const from = laterDate(start,termFrom), to = earlierDate(end,termTo);
    const weekDays = [...days.values()].filter(d=>d.date>=from && d.date<=to);
    const outside = kept.filter(s=>s.date>=termFrom && s.date<=termTo && (!days.has(s.date)));
    const reserved = outside.reduce((sum,s)=>sum+(s.status==='completed' ? actual.get(s.id) ?? s.durationMinutes
      : s.status==='planned' && s.date>=state.today ? s.durationMinutes : 0),0);
    let budget = weekBudget(rule,termFrom,termTo) - reserved - weekDays.reduce((n,d)=>n+d.used,0);
    if (explicitTimed.some(s=>s.date>=from && s.date<=to)) {
      studyLimitException ||= budget<0 || weekDays.some(day=>day.used>day.limit && explicitTimed.some(s=>s.date===day.date));
    }
    const tasks = demand.weekTasks(termFrom,termTo,from,to,(date,courseId)=>{
      if (!allowed(courseId,date)) return 0;
      if (date>end && date<=state.profile.semesterEnd) return 1;
      return plausibleDays.has(date) ? 1 : 0;
    });
    const eligible = tasks.map(task=>weekDays.filter(day=>allowed(task.courseId,day.date,day.weekday)));
    const seenStarts = new Map<number,number>();
    while (budget >= minimum) {
      let selected: {task: StudyTask; placement: Candidate; urgent: boolean} | undefined;
      tasks.forEach((task,i) => {
        if (task.remaining < minimum) return;
        const placement = bestPlacement(task,eligible[i],budget,minimum,state.profile.preferredSessionMinutes,rule,
          lastEncounters.get(task.courseId) || [],seenStarts,reading.has(task.courseId),
          task.assessment && demand.avoidNewToday.has(task.assessment.id) ? state.today : undefined);
        if (!placement) return;
        const urgent = (task.requiredThisWeek ?? 0) - task.placed >= minimum;
        if (!selected || (urgent !== selected.urgent ? urgent : placement.score > selected.placement.score)) {
          selected = {task,placement,urgent};
        }
      });
      if (!selected) break;
      const {task,placement:{day,duration,start: at,purpose,existing}} = selected;
      let session: StudySession;
      if (existing) {
        day.existing = day.existing.filter(s=>s.id!==existing.id);
        session = existing.mode === 'timed' && at !== undefined && at !== Date.parse(existing.start)
          ? {...existing,start:new Date(at).toISOString(),end:new Date(at+duration*MINUTE).toISOString()} : existing;
      } else {
        const focus = purpose;
        const key = 'study:'+task.courseId+':'+(task.assessment?.id || focus)+':'+day.date+':'+at;
        let id = uuid(key);
        for (let suffix=1; occupiedIds.has(id); suffix++) id = uuid(key+':'+suffix);
        occupiedIds.add(id);
        const title = naturalStudyTitle(state, 'dedicated', task.courseId, task.assessment?.id);
        session = { id, courseId:task.courseId, ...(task.assessment ? {assessmentId:task.assessment.id} : {}),
          date:day.date,durationMinutes:duration,status:'planned',purpose:focus,
          title,
          ...(at === undefined ? {mode:'flexible'} : {
            mode:'timed',start:new Date(at).toISOString(),end:new Date(at+duration*MINUTE).toISOString()
          }) };
      }
      reserve(day,session);
      generated.push(session);
      if (existing) usedIds.add(existing.id);
      const dates = lastEncounters.get(task.courseId) || [];
      if (!dates.includes(day.date)) lastEncounters.set(task.courseId,[...dates,day.date]);
      if (at !== undefined) {
        const clock = Math.round((at-day.midnight)/MINUTE/15);
        seenStarts.set(clock,(seenStarts.get(clock)||0)+1);
      }
      budget -= duration;
      task.remaining -= duration;
      task.placed += duration;
    }
    demand.recordWeek(tasks);
  }

  // When equivalent work needs a nearby new slot, retain its identity.
  const reusable = editable.filter(s=>!usedIds.has(s.id));
  const sessions = generated.map(s=>{
    if (usedIds.has(s.id)) return s;
    const index = reusable.findIndex(old=>old.courseId===s.courseId && old.assessmentId===s.assessmentId &&
      old.title!=='Catch-up study' && (!old.purpose || old.purpose===s.purpose) && Math.abs(daysBetween(old.date,s.date))<=7);
    if (index < 0) return s;
    const [original] = reusable.splice(index,1);
    return {...s,id:original.id,...(original.postponements && {postponements:original.postponements})};
  }).sort((a,b)=>a.date.localeCompare(b.date) ||
    ((a.mode==='timed' ? Date.parse(a.start) : Infinity)-(b.mode==='timed' ? Date.parse(b.start) : Infinity)) ||
    a.courseId.localeCompare(b.courseId) || a.id.localeCompare(b.id));
  const studyShortfalls = demand.shortfalls();
  return {
    sessions: [...kept,...sessions], studyShortfalls, studyLimitException,
    unscheduledMinutes: studyShortfalls.reduce((n,s)=>n+s.minutes,0)
  };
}
