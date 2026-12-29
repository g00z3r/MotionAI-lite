import { z } from 'zod';
import { academicOccurrences } from '../../../shared/academicCalendar';
import { importedCourseCode } from '../../../shared/courseIdentity';
import type { ApplicationServices } from '../../../shared/services';
import { academicTitleKey } from '../../../shared/syllabusReview';
import type { AcademicActivity } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';

export const consolidateCourseSchema = z.object({
  semesterId: z.string().min(1).max(200),
  sourceRevision: z.number().int().nonnegative(),
  importedCourseId: z.string().min(1).max(200),
  savedCourseId: z.string().min(1).max(200)
}).strict();

export function courseConsolidationServices(store: Store): Pick<ApplicationServices, 'consolidateImportedCourse'> {
  return {
    async consolidateImportedCourse(raw) {
      const input = consolidateCourseSchema.parse(raw);
      return store.scope(input.semesterId).mutate(state => {
        if (state.revision !== input.sourceRevision) {
          throw new ServiceError('STALE', 'The semester changed. Review the two courses again.');
        }
        const source = state.courses.find(course => course.id === input.importedCourseId);
        const target = state.courses.find(course => course.id === input.savedCourseId);
        const code = source && importedCourseCode(source.code);
        const receipts = state.lmsImports?.filter(receipt => receipt.courseId === source?.id) ?? [];
        if (!source || !target || source.id === target.id || !receipts.length || !code || code !== importedCourseCode(target.code)) {
          throw new ServiceError('INVALID_INPUT', 'Choose two saved records of the same LMS course.');
        }

        const meetingTimes = () => JSON.stringify(academicOccurrences(state, state.semester.start, state.semester.end)
          .map(row => [row.id, row.start, row.end]).sort((a, b) => a[0].localeCompare(b[0])));
        const before = meetingTimes();
        // A course-specific break retains its original set of series when the two timetables join.
        for (const exception of state.academicExceptions ?? []) {
          if (!exception.activityIds && (exception.courseId === source.id || exception.courseId === target.id)) {
            exception.activityIds = (state.academicActivities ?? [])
              .filter(activity => activity.courseId === exception.courseId).map(activity => activity.id);
          }
        }
        const oldGoals = state.goals.filter(goal => goal.courseId === source.id);
        const originalGoals = structuredClone(oldGoals);
        const linkedIds = new Set(receipts.flatMap(receipt => Object.values(receipt.assignments).map(item => item.id)));
        const archivedFacts: AcademicActivity[] = [];
        for (const fact of state.academicActivities ?? []) {
          if (fact.courseId !== source.id || fact.kind !== 'assessment' || !linkedIds.has(fact.id) ||
            fact.weightPercent != null || fact.workload || fact.remainingCorrection || fact.estimatedStudyMinutes ||
            fact.groupId || fact.aggregate || fact.completions?.length || fact.evidence?.length ||
            state.sessions.some(session => session.assessmentId === fact.id)) continue;
          const matches = [...state.assessments, ...(state.academicActivities ?? []).filter(row => row.kind === 'assessment' && !row.aggregate)]
            .filter(row => row.courseId === target.id && academicTitleKey(row.title) === academicTitleKey(fact.title) &&
              (!fact.dueDate || fact.dueDate === row.dueDate));
          if (matches.length !== 1) continue;
          for (const receipt of receipts) for (const entry of Object.values(receipt.assignments)) {
            if (entry.id === fact.id) entry.id = matches[0].id;
          }
          for (const update of state.integrationUpdates ?? []) {
            if (update.assessmentId === fact.id) update.assessmentId = matches[0].id;
          }
          archivedFacts.push(fact);
        }
        const archivedIds = new Set(archivedFacts.map(fact => fact.id));
        state.academicActivities = state.academicActivities?.filter(fact => !archivedIds.has(fact.id));

        const people = [...new Map([...(source.details?.people ?? []), ...(target.details?.people ?? [])]
          .map(person => [person.id, person])).values()];
        if (people.length > 30) throw new ServiceError('CONFLICT', 'These courses have more than 30 contacts together. Review the contacts first.');
        target.details = { ...source.details, ...target.details, ...(people.length ? { people } : {}) };
        const move = (rows: Array<{ courseId?: string }> = []) => {
          for (const row of rows) if (row.courseId === source.id) row.courseId = target.id;
        };
        for (const rows of [
          state.assessments, state.academicActivities, state.academicExceptions, state.documents,
          state.syllabusImports, state.lmsImports, state.integrationUpdates, state.sessions, state.learningResponses
        ]) move(rows);
        for (const log of state.logs) if (log.workloadEvidence) move([log.workloadEvidence]);
        for (const checkIn of state.checkIns) {
          if (Object.hasOwn(checkIn.confidence, source.id) && !Object.hasOwn(checkIn.confidence, target.id)) {
            checkIn.confidence[target.id] = checkIn.confidence[source.id];
          }
        }
        if (meetingTimes() !== before) {
          throw new ServiceError('CONFLICT', 'These course records have different class exceptions. Review their timetables before combining them.');
        }
        if (state.goals.some(goal => goal.courseId === target.id)) {
          state.goals = state.goals.filter(goal => goal.courseId !== source.id);
        } else move(oldGoals);
        state.courses = state.courses.filter(course => course.id !== source.id);
        (state.courseConsolidations ??= []).push({
          course: source, originalGoals, into: target.id, sourceRevision: input.sourceRevision, archivedFacts
        });
        return target;
      });
    }
  };
}
