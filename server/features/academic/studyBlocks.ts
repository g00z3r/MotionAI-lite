import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { BlockRecommendation, LocalDate, StudentContext, StudyBlockKind, StudySession, Timestamp } from '../../../shared/types';
import { instant, localParts } from '../../../shared/calendarTime';
import { academicDeadlines, academicOccurrences, calendarDay, isClassKind } from '../../../shared/academicCalendar';
import { studyCapacity } from '../../../shared/studyCapacity';
import { assessmentKind, studyPurpose } from '../../../shared/studyWorkload';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { workloadModel } from './workloadEstimate';
import { forecastWorkload } from './workloadForecast';
import { daysBetween, priority } from './studyDemand';

const MINUTE = 60_000;

export function naturalStudyTitle(
  state: StudentContext,
  blockKind: StudyBlockKind,
  courseId?: string,
  assessmentId?: string
): string {
  if (blockKind === 'general' || !courseId) return 'Study time';
  const course = state.courses.find(c => c.id === courseId);
  if (assessmentId) {
    const assessment = academicDeadlines(state).find(a => a.id === assessmentId && a.courseId === courseId);
    if (assessment) {
      const kind = assessmentKind(assessment);
      if (kind === 'midterm' || kind === 'final' || kind === 'test' || kind === 'quiz') {
        return /\bprep(?:aration)?\b/i.test(assessment.title)
          ? assessment.title
          : `${assessment.title} preparation`;
      }
      return assessment.title;
    }
  }
  if (course) {
    const shortName = course.name.trim().split(/[:–—-]/)[0].trim();
    return shortName && shortName.length <= 28 ? `${shortName} study` : `${course.code} study`;
  }
  return 'Study time';
}

function validateTimedSlot(
  state: StudentContext,
  date: LocalDate,
  startIso: Timestamp,
  endIso: Timestamp,
  excludeSessionId?: string
): { startMs: number; endMs: number; durationMinutes: number } {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new ServiceError('INVALID_INPUT', 'Choose an end time after the start time.');
  }
  const durationMinutes = Math.round((endMs - startMs) / MINUTE);
  if ((endMs - startMs) % MINUTE !== 0 || durationMinutes < 15 || durationMinutes > 360) {
    throw new ServiceError('INVALID_INPUT', 'Study blocks must be between 15 minutes and 6 hours.');
  }
  const zone = state.profile.timezone;
  const startLocal = localParts(startMs, zone);
  const endLocal = localParts(endMs - 1, zone);
  if (startLocal.date !== date || endLocal.date !== date) {
    throw new ServiceError('INVALID_INPUT', 'Study blocks must stay within a single local day.');
  }
  if (date < state.today) {
    throw new ServiceError('HISTORY_PROTECTED', 'Study blocks can only be scheduled on today or future dates.');
  }
  if (date < state.semester.start || date > state.semester.end) {
    throw new ServiceError('INVALID_DATE', 'Study block must fall within the active semester.');
  }
  const { occupied } = studyCapacity(state, date);
  if (occupied.some(slot => startMs < slot.end && endMs > slot.start)) {
    throw new ServiceError('CONFLICT', 'That time overlaps a class, commitment, or scheduled assessment.');
  }
  const overlapsOtherStudy = state.sessions.some(
    s =>
      s.id !== excludeSessionId &&
      s.mode === 'timed' &&
      s.status !== 'missed' &&
      s.date === date &&
      startMs < Date.parse(s.end) &&
      endMs > Date.parse(s.start)
  );
  if (overlapsOtherStudy) {
    throw new ServiceError('CONFLICT', 'That time overlaps another study block.');
  }
  return { startMs, endMs, durationMinutes };
}

function validateAssessmentLink(
  state: StudentContext,
  courseId: string,
  assessmentId: string,
  date: LocalDate,
  endMs?: number
) {
  const assessment = academicDeadlines(state).find(a => a.id === assessmentId && a.courseId === courseId);
  if (!assessment) throw new ServiceError('NOT_FOUND', 'Assessment not found for this course.');
  if (date > assessment.dueDate) {
    throw new ServiceError('INVALID_DATE', 'Study block cannot be scheduled after the assessment deadline.');
  }
  if (date === assessment.dueDate && assessment.start && endMs !== undefined && endMs > Date.parse(assessment.start)) {
    throw new ServiceError('INVALID_DATE', 'Study block must finish before the timed assessment starts.');
  }
  return assessment;
}

export function recommendTasksForBlock(
  state: StudentContext,
  date: LocalDate,
  durationMinutes: number,
  excludeSessionId?: string
): BlockRecommendation[] {
  const excluded = excludeSessionId ? state.sessions.find(s => s.id === excludeSessionId) : undefined;
  const model = workloadModel(state);
  const outlook = new Map(forecastWorkload(state, true).items.map(item => [item.id, item]));
  const coursesById = new Map(state.courses.map(c => [c.id, c]));
  const classesToday = new Set(
    academicOccurrences(state, date, date)
      .filter(a => a.confirmed && !a.optional && isClassKind(a.kind))
      .map(a => a.courseId)
  );
  const recommendations: BlockRecommendation[] = [];

  for (const assessment of model.deadlines) {
    if (assessment.gradePercent !== null || assessment.dueDate < date) continue;
    if (assessment.workload?.releaseDate && date < assessment.workload.releaseDate) continue;
    if (excluded?.assessmentId === assessment.id && excluded.courseId === assessment.courseId) continue;
    const course = coursesById.get(assessment.courseId);
    if (!course) continue;
    const est = model.estimate(assessment);
    if (est.remaining <= 0) continue;
    const forecast = outlook.get(assessment.id);
    const daysLeft = Math.max(0, daysBetween(date, assessment.dueDate));
    const hasClassToday = classesToday.has(course.id);
    const fitsCleanly = est.remaining <= durationMinutes ? 2 : 0;
    const shortageBonus = forecast?.missing ? 6 : 0;
    const urgency = (4 + (assessment.weightPercent ?? 10) / 12) / (1 + daysLeft / 4);
    const score = priority(state, course, date) + urgency + shortageBonus + (hasClassToday ? 2.5 : 0) + fitsCleanly;
    const suggestedMinutes = Math.max(15, Math.min(durationMinutes, est.remaining));
    const parts: string[] = [];
    if (daysLeft === 0) parts.push('Due today');
    else if (daysLeft === 1) parts.push('Due tomorrow');
    else parts.push(`Due in ${Math.round(daysLeft)} days`);
    parts.push(`${est.remaining} min left`);
    if (hasClassToday) parts.push('Class today');
    if (forecast?.missing) parts.push('Tight week');
    const kind = assessmentKind(assessment);
    const title =
      kind === 'midterm' || kind === 'final' || kind === 'test' || kind === 'quiz'
        ? (/\bprep(?:aration)?\b/i.test(assessment.title) ? assessment.title : `${assessment.title} preparation`)
        : assessment.title;
    recommendations.push({
      courseId: course.id,
      courseCode: course.code,
      assessmentId: assessment.id,
      title,
      suggestedMinutes,
      remainingMinutes: est.remaining,
      dueDate: assessment.dueDate,
      reason: parts.join(' · '),
      studyTip: studyPurpose[est.purpose]?.approach,
      score: Math.round(score * 10) / 10
    });
  }

  // Include meaningful course-level study contenders for courses not already represented above
  const representedCourses = new Set(recommendations.map(r => r.courseId));
  for (const course of state.courses) {
    if (representedCourses.has(course.id)) continue;
    if (excluded && !excluded.assessmentId && excluded.courseId === course.id && excluded.blockKind !== 'general') continue;
    const hasClassToday = classesToday.has(course.id);
    const score = priority(state, course, date) + (hasClassToday ? 2 : 0) - 3;
    const suggestedMinutes = Math.min(durationMinutes, Math.max(30, Math.min(60, state.profile.preferredSessionMinutes)));
    recommendations.push({
      courseId: course.id,
      courseCode: course.code,
      title: naturalStudyTitle(state, 'dedicated', course.id),
      suggestedMinutes,
      remainingMinutes: suggestedMinutes,
      reason: hasClassToday ? 'Class today' : 'Course study',
      studyTip: hasClassToday ? studyPurpose['lecture-review'].approach : studyPurpose['active-recall'].approach,
      score: Math.round(score * 10) / 10
    });
  }

  return recommendations.sort((a, b) => b.score - a.score).slice(0, 6);
}

export function studyBlockServices(
  store: Store
): Pick<
  ApplicationServices,
  'createStudyBlock' | 'updateStudyBlock' | 'deleteStudyBlock' | 'getBlockRecommendations'
> {
  return {
    createStudyBlock: input =>
      store.mutate(state => {
        const blockKind: StudyBlockKind = input.blockKind ?? (input.courseId ? 'dedicated' : 'general');
        const courseId = blockKind === 'general' ? '' : input.courseId || '';
        if (blockKind === 'dedicated') {
          requireRecord(state.courses.find(c => c.id === courseId), 'Course');
        }
        const { startMs, endMs, durationMinutes } = validateTimedSlot(state, input.date, input.start, input.end);
        if (blockKind === 'dedicated' && input.assessmentId) {
          validateAssessmentLink(state, courseId, input.assessmentId, input.date, endMs);
        }
        const title = input.title?.trim() || naturalStudyTitle(state, blockKind, courseId, input.assessmentId);
        const seriesId = input.recurrence ? randomUUID() : undefined;
        const created: StudySession[] = [];

        const isReserved = input.reserved ?? true;
        const first: StudySession = {
          id: randomUUID(),
          courseId,
          ...(blockKind === 'dedicated' && input.assessmentId ? { assessmentId: input.assessmentId } : {}),
          date: input.date,
          mode: 'timed',
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
          durationMinutes,
          status: 'planned',
          title,
          ...(isReserved ? { reserved: true } : { userPlaced: true }),
          blockKind,
          ...(seriesId ? { seriesId } : {})
        };
        state.sessions.push(first);
        created.push(first);

        if (input.recurrence) {
          const intervalDays = (input.recurrence.intervalWeeks ?? 1) * 7;
          const until = input.recurrence.until <= state.semester.end ? input.recurrence.until : state.semester.end;
          const zone = state.profile.timezone;
          const startMin = localParts(startMs, zone).minutes;
          for (let nextDate = calendarDay(input.date, intervalDays); nextDate <= until; nextDate = calendarDay(nextDate, intervalDays)) {
            if (blockKind === 'dedicated' && input.assessmentId) {
              const assessment = academicDeadlines(state).find(a => a.id === input.assessmentId);
              if (assessment && nextDate > assessment.dueDate) break;
            }
            let nextStartMs: number;
            try {
              nextStartMs = instant(nextDate, startMin, zone);
            } catch {
              continue;
            }
            const nextEndMs = nextStartMs + durationMinutes * MINUTE;
            try {
              validateTimedSlot(state, nextDate, new Date(nextStartMs).toISOString(), new Date(nextEndMs).toISOString());
              if (blockKind === 'dedicated' && input.assessmentId) {
                validateAssessmentLink(state, courseId, input.assessmentId, nextDate, nextEndMs);
              }
            } catch {
              // Skip recurring dates that conflict with fixed classes/commitments/deadlines
              continue;
            }
            const occurrence: StudySession = {
              id: randomUUID(),
              courseId,
              ...(blockKind === 'dedicated' && input.assessmentId ? { assessmentId: input.assessmentId } : {}),
              date: nextDate,
              mode: 'timed',
              start: new Date(nextStartMs).toISOString(),
              end: new Date(nextEndMs).toISOString(),
              durationMinutes,
              status: 'planned',
              title,
              reserved: true,
              blockKind,
              seriesId
            };
            state.sessions.push(occurrence);
            created.push(occurrence);
          }
        }

        return { created, count: created.length };
      }),

    updateStudyBlock: input =>
      store.mutate(state => {
        const idx = state.sessions.findIndex(s => s.id === input.sessionId);
        if (idx < 0) throw new ServiceError('NOT_FOUND', 'Study block not found.');
        const current = state.sessions[idx];
        if (current.status !== 'planned' || current.date < state.today) {
          throw new ServiceError('HISTORY_PROTECTED', 'Completed and past study sessions cannot be modified.');
        }

        const nextMode = input.mode ?? current.mode;
        const nextBlockKind: StudyBlockKind =
          input.blockKind ?? (nextMode === 'flexible' ? 'dedicated' : current.blockKind ?? (current.courseId ? 'dedicated' : 'general'));
        const nextCourseId =
          nextBlockKind === 'general'
            ? ''
            : input.courseId !== undefined
              ? input.courseId
              : current.courseId;
        const nextAssessmentId =
          nextBlockKind === 'general'
            ? undefined
            : input.assessmentId === null
              ? undefined
              : input.assessmentId !== undefined
                ? input.assessmentId
                : current.assessmentId;

        if (nextBlockKind === 'dedicated' || nextMode === 'flexible') {
          if (!nextCourseId) throw new ServiceError('INVALID_INPUT', 'Choose a course for a dedicated study block.');
          requireRecord(state.courses.find(c => c.id === nextCourseId), 'Course');
        }

        const nextDate = input.date ?? (input.start ? localParts(Date.parse(input.start), state.profile.timezone).date : current.date);
        if (nextDate < state.today) {
          throw new ServiceError('HISTORY_PROTECTED', 'Study blocks can only be scheduled on today or future dates.');
        }
        if (nextDate < state.semester.start || nextDate > state.semester.end) {
          throw new ServiceError('INVALID_DATE', 'Study block must fall within the active semester.');
        }

        const titleChangedByConversion =
          input.title === undefined &&
          (input.blockKind !== undefined || input.courseId !== undefined || input.assessmentId !== undefined);
        const nextTitle =
          input.title?.trim() ||
          (titleChangedByConversion
            ? naturalStudyTitle(state, nextBlockKind, nextCourseId, nextAssessmentId)
            : current.title);

        let updated: StudySession;
        if (nextMode === 'flexible') {
          if (nextAssessmentId) validateAssessmentLink(state, nextCourseId, nextAssessmentId, nextDate);
          updated = {
            id: current.id,
            courseId: nextCourseId,
            ...(nextAssessmentId ? { assessmentId: nextAssessmentId } : {}),
            date: nextDate,
            mode: 'flexible',
            durationMinutes: input.durationMinutes ?? current.durationMinutes,
            status: 'planned',
            title: nextTitle,
            ...(current.purpose ? { purpose: current.purpose } : {})
          };
        } else {
          const startIso = input.start ?? (current.mode === 'timed' ? current.start : undefined);
          const endIso = input.end ?? (current.mode === 'timed' ? current.end : undefined);
          if (!startIso || !endIso) {
            throw new ServiceError('INVALID_INPUT', 'Provide start and end times for a timed study block.');
          }
          const { startMs, endMs, durationMinutes } = validateTimedSlot(state, nextDate, startIso, endIso, current.id);
          if (nextBlockKind === 'dedicated' && nextAssessmentId) {
            validateAssessmentLink(state, nextCourseId, nextAssessmentId, nextDate, endMs);
          }
          const nextReserved = input.reserved !== undefined ? input.reserved : !!current.reserved;
          const slotChanged =
            input.date !== undefined ||
            input.start !== undefined ||
            input.end !== undefined ||
            input.durationMinutes !== undefined;
          const nextUserPlaced = !nextReserved && (slotChanged || !!current.userPlaced);
          updated = {
            id: current.id,
            courseId: nextCourseId,
            ...(nextBlockKind === 'dedicated' && nextAssessmentId ? { assessmentId: nextAssessmentId } : {}),
            date: nextDate,
            mode: 'timed',
            start: new Date(startMs).toISOString(),
            end: new Date(endMs).toISOString(),
            durationMinutes,
            status: 'planned',
            title: nextTitle,
            ...(nextReserved ? { reserved: true } : {}),
            ...(nextUserPlaced ? { userPlaced: true } : {}),
            blockKind: nextBlockKind,
            ...(current.purpose ? { purpose: current.purpose } : {}),
            ...(current.seriesId ? { seriesId: current.seriesId } : {})
          };
        }

        state.sessions[idx] = updated;
        return updated;
      }),

    deleteStudyBlock: ({ sessionId, scope }) =>
      store.mutate(state => {
        const target = requireRecord(state.sessions.find(s => s.id === sessionId), 'Study block');
        if (target.status !== 'planned' || target.date < state.today) {
          throw new ServiceError('HISTORY_PROTECTED', 'Completed and past study sessions cannot be deleted.');
        }
        if (scope === 'series' && target.seriesId) {
          const before = state.sessions.length;
          state.sessions = state.sessions.filter(
            s => !(s.seriesId === target.seriesId && s.status === 'planned' && s.date >= target.date)
          );
          return { removed: before - state.sessions.length };
        }
        state.sessions = state.sessions.filter(s => s.id !== sessionId);
        return { removed: 1 };
      }),

    async getBlockRecommendations({ date, durationMinutes, excludeSessionId }) {
      const state = store.read();
      return recommendTasksForBlock(state, date, durationMinutes, excludeSessionId);
    }
  };
}
