import { randomUUID } from 'node:crypto';
import { inspectDocument } from '../features/academic/documentIntelligence';
import { commitmentInput } from './validation';
import { editingServices } from '../features/academic/editing';
import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices, previewAfterEdit } from '../features/academic/services';
import { accountabilityServices } from '../features/accountability/services';
import { savePlanningAvailability } from '../features/academic/planning';
import { undoEdit } from './undo';
import { changeCommitment } from '../features/academic/commitments';
import { activityServices } from '../features/academic/activities';
import { syllabusServices } from '../features/academic/syllabusReview';
export function createServices(store: Store): ApplicationServices {
  return { inspectDocument: input=>inspectDocument(store,input), ...editingServices(store), ...academicServices(store), ...accountabilityServices(store), ...activityServices(store), ...syllabusServices(store),
    async getConversation({id}) { return store.conversation(id); },
    saveConversation: ({id,state}) => store.saveConversation(id,state),
    undoAcademicEdit: ({semesterId,before,after}) => store.scope(semesterId).mutate(state=>undoEdit(state,before,after)),
    async addCommitment(input) { const validated=commitmentInput.parse(input); return store.mutate(state=>{ const commitment={id:randomUUID(),...validated};state.commitments.push(commitment);previewAfterEdit(state,'Commitment added: reconcile study time around fixed commitments');return commitment; }); },
    editCommitment: input=>store.mutate(state=>changeCommitment(state,input)!),
    removeCommitment: ({id})=>store.mutate(state=>{changeCommitment(state,{id});return {removed:true};}),
    async getStudentContext() { return store.read(); },
    updateStudentProfile: ({ patch }) => store.mutate(state => {
      Object.assign(state.profile,patch);
      if(patch.preferredSessionMinutes!==undefined||patch.studyPreference!==undefined) previewAfterEdit(state,'Study preferences updated: preview future session allocations');
      return state.profile;
    }),
    updateAvailability: input => store.mutate(state => savePlanningAvailability(state,input))
  };
}
