import { isDeepStrictEqual as equal } from 'node:util';
import type { StudentContext } from '../../shared/types';
import { ServiceError } from './errors';
import { savePlanningAvailability } from '../features/academic/planning';
import { validateClassConflicts } from '../features/academic/activities';
// Compare only fields touched by the original edit; unrelated later edits survive.
export function undoEdit(state: StudentContext, before: StudentContext, after: StudentContext) {
    if (state.semester.id !== before.semester.id || state.semester.id !== after.semester.id)
        throw new ServiceError('SEMESTER_CHANGED', 'Undo belongs to another semester.');
    const conflict = () => { throw new ServiceError('UNDO_CONFLICT', 'The same record changed since that action. I left your newer work intact. We can make a new targeted edit instead.'); };
    for (const key of ['name', 'preferredSessionMinutes', 'studyPreference'] as const) {
        if (!equal(before.profile[key], after.profile[key])) {
            if (!equal(state.profile[key], after.profile[key]))
                conflict();
            Object.assign(state.profile, { [key]: before.profile[key] });
        }
    }
    for (const key of ['courses', 'assessments', 'goals', 'commitments', 'documents', 'availability', 'academicActivities', 'academicExceptions'] as const) {
        const old = new Map((before[key]||[]).map(r => [r.id, r])), next = new Map((after[key]||[]).map(r => [r.id, r]));
        for (const id of new Set([...old.keys(), ...next.keys()])) {
            const a = old.get(id), b = next.get(id);
            if (equal(a, b))
                continue;
            const current = state[key]?.find(r => r.id === id);
            if (!equal(current, b))
                conflict();
            // Undo must not erase records that acquired dependent history after creation.
            if (!a && key === 'courses' && (state.sessions.some(s => s.courseId === id) || state.assessments.some(s => s.courseId === id)))
                conflict();
            if (!a && key === 'assessments' && state.sessions.some(s => s.assessmentId === id))
                conflict();
            if (key === 'commitments' && (a || b) && ((a || b) as {
                start: string;
            }).start.slice(0, 10) < state.today)
                conflict();
            const list = state[key] as Array<{
                id: string;
            }>;
            const index = list.findIndex(r => r.id === id);
            if (a && index >= 0)
                list[index] = structuredClone(a);
            else if (a)
                list.splice(Math.min((before[key]||[]).findIndex(r => r.id === id), list.length), 0, structuredClone(a));
            else if (index >= 0)
                list.splice(index, 1);
        }
    }
    validateClassConflicts(state);
    savePlanningAvailability(state, { availability: state.availability });
    return { restored: true };
}
