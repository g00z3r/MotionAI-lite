import { randomUUID } from 'node:crypto';
import { commitmentInput } from './validation';
import { editingServices } from '../features/academic/editing';
import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices, previewAfterEdit } from '../features/academic/services';
import { accountabilityServices } from '../features/accountability/services';
import { savePlanningAvailability } from '../features/academic/planning';
export function createServices(store: Store): ApplicationServices {
  return { ...editingServices(store), ...academicServices(store), ...accountabilityServices(store),
    async addCommitment(input) { const validated=commitmentInput.parse(input); return store.mutate(state=>{ const commitment={id:randomUUID(),...validated};state.commitments.push(commitment);previewAfterEdit(state,'Commitment added: reconcile study time around fixed commitments');return commitment; }); },
    async getStudentContext() { return store.read(); },
    updateStudentProfile: ({ patch }) => store.mutate(state => {
      Object.assign(state.profile,patch);
      if(patch.preferredSessionMinutes!==undefined||patch.studyPreference!==undefined) previewAfterEdit(state,'Study preferences updated: preview future session allocations');
      return state.profile;
    }),
    updateAvailability: input => store.mutate(state => savePlanningAvailability(state,input))
  };
}
