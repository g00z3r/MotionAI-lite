import type { StudentContext } from '../../../shared/types';
import { requireRecord } from '../../core/errors';
import { commitmentInput } from '../../core/validation';
import { savePlanningAvailability } from './planning';
export function changeCommitment(state: StudentContext, input: {
    id: string;
    title: string;
    start: string;
    end: string;
} | {
    id: string;
}, adapt = true) {
    const old = requireRecord(state.commitments.find(c => c.id === input.id), 'Commitment');
    const next = 'title' in input ? { id: old.id, ...commitmentInput.parse(input) } : undefined;
    savePlanningAvailability(state, { availability: state.availability, commitments: state.commitments.flatMap(c => c.id !== old.id ? [c] : next ? [next] : []) }, adapt);
    return next;
}
