import { academicDeadlines, calendarDay } from '../../../shared/academicCalendar';
import { forecastWorkload } from './workloadForecast';
import { workloadModel } from './workloadEstimate';
export { assessmentEffort } from './workloadEstimate';
import type { Course, StudentContext, StudyPurpose, StudySession } from '../../../shared/types';

type Deadline = ReturnType<typeof academicDeadlines>[number];

export const daysBetween = (from: string, to: string) =>
  (Date.parse(to) - Date.parse(from)) / 86_400_000;
export const laterDate = (a: string, b: string) => a > b ? a : b;
export const earlierDate = (a: string, b: string) => a < b ? a : b;

function coursePriority(state: StudentContext, course: Course, date: string) {
  const graded = state.assessments.filter(a => a.courseId === course.id && a.dueDate <= date && a.gradePercent !== null);
  const weighted = !course.details?.gradingMode || course.details.gradingMode === 'weighted';
  const gradeSignal = weighted && (graded.length || course.currentGrade > 0)
    ? Math.min(2, Math.max(0, course.targetGrade - course.currentGrade) / 12) * Math.min(1, (graded.length + 1) / 3)
    : 0;
  return 2 + .65 * course.difficulty + .5 * (5 - course.confidence) + gradeSignal;
}

export function priority(state: StudentContext, course: Course, date: string) {
  const urgency = state.assessments.filter(a => a.courseId === course.id && a.dueDate >= date && a.gradePercent === null)
    .reduce((max, a) => Math.max(max, (4 + a.weightPercent / 15) / (1 + daysBetween(date, a.dueDate) / 5)), 0);
  return coursePriority(state, course, date) + urgency;
}

export interface StudyTask {
  courseId: string;
  assessment?: Deadline;
  purpose?: StudyPurpose;
  start: string;
  end: string;
  remaining: number;
  requiredThisWeek?: number;
  placed: number;
  score: number;
  forecastDays?: Record<string,number>;
}

export function studyDemand(state: StudentContext, start: string, end: string, fixed: StudySession[], minimum: number) {
  const sessions = new Map(state.sessions.map(s => [s.id, s]));
  const reports = state.logs.flatMap(log => {
    const session = sessions.get(log.sessionId);
    return session ? [{ log, session }] : [];
  });
  const logById = new Map(reports.map(({ log }) => [log.sessionId, log]));
  const model = workloadModel(state);
  const deadlines = model.deadlines;
  const outlook = state.profile.studyPlanning && start===laterDate(state.today,state.profile.semesterStart) ?
    new Map(forecastWorkload(state,true).items.map(item=>[item.id,item])) : undefined;
  const assessments = deadlines.flatMap(assessment => {
    if (assessment.gradePercent !== null || assessment.dueDate < start) return [];
    const estimate = model.estimate(assessment);
    const {purpose} = estimate;
    const opens = laterDate(start, estimate.opens);
    if (opens > end) return [];
    const previous = reports.filter(r => r.session.assessmentId === assessment.id && r.session.courseId === assessment.courseId);
    const reserved = fixed.filter(s => s.assessmentId === assessment.id && s.date >= start && (!assessment.workload?.releaseDate || s.date>=assessment.workload.releaseDate) && s.date <= assessment.dueDate && s.status === 'planned')
      .reduce((sum, s) => sum + s.durationMinutes, 0);
    const remaining = Math.max(0, estimate.remaining - reserved);
    const recent = previous.filter(r => r.log.date >= calendarDay(state.today, -14));
    const reassessed = recent.some(r => r.log.status === 'missed' || r.log.outcome === 'struggling' || r.log.outcome === 'progress');
    // After a reported miss, another session on that same day can reuse existing time but
    // should not immediately book new time into the day the student just reported.
    const avoidNewToday = recent.some(r => r.log.date === state.today && r.log.status === 'missed');
    return remaining ? [{ assessment, purpose, opens, size: remaining, placed: 0, reassessed, avoidNewToday, requested: 0 }] : [];
  });
  const courses = [...state.courses].sort((a,b) => a.id.localeCompare(b.id));
  const needs = new Map(courses.map(course => {
    const recent = reports.filter(r => r.session.courseId === course.id && r.log.date >= calendarDay(state.today, -14));
    const review = recent.filter(r => !r.session.assessmentId);
    const misses = review.filter(r => r.log.status === 'missed').length;
    const difficulty = Math.min(1.5, recent.filter(r => r.log.outcome === 'struggling').length * .75);
    return [course.id, {
      course, score: coursePriority(state, course, state.today) + difficulty,
      goal: state.goals.find(g => g.courseId === course.id),
      reviewNeed: 25 + 5*Math.max(0,course.difficulty-3) + 5*Math.max(0,3-course.confidence) + Math.round(difficulty*10),
      reviewShare: misses >= 3 && misses >= review.length / 2 ? .8 : 1,
      struggling: difficulty > 0
    }] as const;
  }));

  function weekTasks(termFrom: string, termTo: string, from: string, to: string, dayWeight: (date: string, courseId: string) => number) {
    const tasks: StudyTask[] = [];
    for (const item of assessments) {
      const { assessment, opens, size, placed, purpose, reassessed } = item;
      const begin = laterDate(opens, from), finish = earlierDate(to, assessment.dueDate);
      if (begin > finish) continue;
      const need = needs.get(assessment.courseId);
      if (!need) continue;
      let throughWeek = 0, all = 0, thisWeek = 0;
      for (let date = opens; date <= assessment.dueDate; date = calendarDay(date, 1)) {
        const fraction = daysBetween(opens,date)/Math.max(1,daysBetween(opens,assessment.dueDate));
        const pacing = assessment.workload?.pacing;
        const distribution = pacing==='early' ? 2-1.5*fraction : pacing==='late' ? .5+1.5*fraction : 1;
        const flexibleTimedDue = !!state.profile.studyPlanning && state.profile.studyPlanning.mode !== 'timed' && !!assessment.start && date === assessment.dueDate;
        const weight = (flexibleTimedDue ? 0 : dayWeight(date, assessment.courseId)) * distribution * (date === assessment.dueDate ? .6 : 1)
          * (assessment.workload?.finishDaysEarly && date>calendarDay(assessment.dueDate,-assessment.workload.finishDaysEarly) ? .05 : 1);
        all += weight;
        if (date <= finish) throughWeek += weight;
        if (date >= begin && date <= finish) thisWeek += weight;
      }
      // Pace effort over usable days and carry an earlier week's shortfall forward
      // only while this same assessment is still actionable.
      const forecast = outlook?.get(assessment.id);
      const byDate = forecast?.byDate ?? {};
      // A joint capacity assignment can require work this week even when proportional
      // pacing would leave most of it for a later, already committed week.
      const capacityFloor = Object.entries(byDate).reduce((n,[date,minutes])=>n+(date>=start && date<=finish?minutes:0),0);
      const target = Math.min(size,Math.max(capacityFloor,all ? Math.ceil(size * throughWeek / all) : size));
      if (!thisWeek && finish < assessment.dueDate && all) continue;
      // Avoid slicing substantial assessments into tiny sub-30-minute weekly slivers when
      // later weeks before the deadline remain available, without ever inflating total effort.
      const meaningful = size >= 45 ? Math.min(state.profile.preferredSessionMinutes, Math.max(minimum, 30)) : minimum;
      let requested = target;
      if (finish < assessment.dueDate) {
        const rawAdd = requested - placed;
        if (rawAdd > 0 && rawAdd < meaningful) {
          if (capacityFloor <= placed) {
            if (rawAdd < meaningful * 0.65) {
              requested = placed;
            } else {
              requested = Math.min(size, placed + meaningful);
            }
          } else {
            const bumped = Math.min(size, Math.max(capacityFloor, placed + meaningful));
            requested = size - bumped === 0 || size - bumped >= meaningful ? bumped : Math.max(capacityFloor, Math.min(size, placed + minimum));
          }
        } else if (rawAdd >= meaningful && requested < size) {
          const rounded = placed + Math.round(rawAdd / 5) * 5;
          if (rounded >= capacityFloor && rounded <= size && rounded - placed >= meaningful) {
            requested = rounded;
          }
        }
        const leftAfter = size - requested;
        if (leftAfter > 0 && leftAfter < meaningful) {
          if (size - meaningful >= Math.max(capacityFloor, placed + meaningful)) {
            requested = size - meaningful;
          } else if (leftAfter < minimum) {
            requested = size - minimum >= Math.max(capacityFloor, placed) ? size - minimum : size;
          } else if (capacityFloor <= placed && size - placed <= state.profile.preferredSessionMinutes * 1.25) {
            requested = size;
          }
        }
      }
      item.requested = Math.max(item.requested, requested);
      const remaining = Math.max(0, requested - placed);
      const requiredThisWeek = finish === assessment.dueDate ? remaining : Math.min(remaining, Math.max(0, capacityFloor - placed));
      const daysUntilDue = daysBetween(begin, assessment.dueDate);
      if (remaining) tasks.push({
        courseId: assessment.courseId, assessment, purpose, remaining, requiredThisWeek,
        forecastDays:forecast && (need.goal?.studyWeekdays || forecast.windowCapacity<=size*1.2) && assessments.some(other=>other!==item && other.opens<=finish && other.assessment.dueDate>=begin) ? byDate : undefined, placed: 0, start: begin, end: finish,
        score: need.score + 6 + (assessment.weightPercent??0) / 15 + 5 / (1 + daysUntilDue / 4)
          + (finish === assessment.dueDate && daysUntilDue <= 2 ? 6 / (1 + daysUntilDue) : 0)
          + (reassessed ? 1 : 0)
      });
    }
    if (state.profile.studyPlanning?.optionalReview === false) return tasks;
    for (const { course, goal, score, reviewShare, reviewNeed, struggling } of needs.values()) {
      const target = Math.round(Math.min(goal?.weeklyMinutes || 0,state.profile.studyPlanning ? 20 : reviewNeed) * reviewShare);
      const activity = state.sessions.filter(s => s.courseId === course.id && s.date >= termFrom && s.date <= termTo);
      const credit = activity.reduce((total, s) => {
        const log = logById.get(s.id);
        if (s.status === 'planned' && (s.date < from || s.date > to) && s.date >= state.today) return total + s.durationMinutes;
        // A missed review doesn't need to be rebooked. An assessment may still
        // have finite work remaining, evaluated separately above.
        if (s.status !== 'planned') return total + (s.assessmentId ? log?.actualMinutes ?? (s.status === 'completed' ? s.durationMinutes : 0)
          : Math.max(log?.actualMinutes || 0, s.durationMinutes));
        return total;
      }, 0);
      const days = daysBetween(from, to) + 1;
      const reviewTarget = Math.max(0, Math.min(Math.max(minimum,Math.round(target * days / 7)),target-credit));
      const assessmentDemand = tasks.filter(t => t.assessment && t.courseId === course.id).reduce((n,t) => n + t.remaining, 0);
      const finishedPreparation = reports.some(({log,session})=>session.courseId===course.id&&session.assessmentId&&
        log.outcome==='finished'&&log.date<=termTo&&deadlines.some(a=>a.id===session.assessmentId&&a.dueDate>=termFrom));
      if (finishedPreparation) continue;
      const remaining = Math.max(0, reviewTarget - assessmentDemand);
      if (remaining) tasks.push({ courseId: course.id, remaining, placed: 0, start: from, end: to, score,
        purpose: struggling ? 'active-recall' : undefined });
    }
    return tasks;
  }
  return {
    weekTasks,
    recordWeek(tasks: StudyTask[]) {
      for (const task of tasks) {
        const item = assessments.find(a => a.assessment === task.assessment);
        if (item) item.placed += task.placed;
      }
    },
    avoidNewToday: new Set(assessments.filter(a => a.avoidNewToday).map(a => a.assessment.id)),
    shortfalls: () => assessments.flatMap(a => a.requested > a.placed
      ? [{ assessmentId: a.assessment.id, minutes: a.requested - a.placed, estimateMinutes:a.size }] : []),
  };
}
