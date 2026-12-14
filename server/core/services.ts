import { inspectDocument } from '../features/academic/documentSearch';
import { editingServices } from '../features/academic/editing';
import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices, changedBlockDates, previewAfterEdit } from '../features/academic/services';
import { sameStudyPreferences } from '../../shared/studyWorkload';
import { accountabilityServices } from '../features/accountability/services';
import { savePlanningAvailability } from '../features/academic/planning';
import { addCommitmentToDraft, changeCommitment } from '../features/academic/commitments';
import { activityServices } from '../features/academic/activities';
import { syllabusServices } from '../features/academic/syllabusReview';
import { studyPreferencesSchema } from './validation';
import { structureServices } from '../features/academic/structures';
export function createServices(store: Store): ApplicationServices {
  return { inspectDocument: input=>inspectDocument(store,input), ...editingServices(store), ...academicServices(store), ...accountabilityServices(store), ...activityServices(store), ...syllabusServices(store), ...structureServices(store),
    addCommitment: input => store.mutate(state => {
      const commitment = addCommitmentToDraft(state, input);
      previewAfterEdit(state, 'Commitment added: reconcile study time around fixed commitments',{repairDates:changedBlockDates(state,[],[commitment])});
      return commitment;
    }),
    editCommitment: input=>store.mutate(state=>changeCommitment(state,input)!),
    removeCommitment: ({id})=>store.mutate(state=>{changeCommitment(state,{id});return {removed:true};}),
    async getStudentContext() { return store.read(); },
    updateStudentProfile: ({ patch }) => store.mutate(state => {
      Object.assign(state.profile,patch);
      if(patch.preferredSessionMinutes!==undefined||patch.studyPreference!==undefined) previewAfterEdit(state,'Study preferences updated: preview future session allocations');
      return state.profile;
    }),
    saveStudyPreferences: raw => store.mutate(state=>{
      const {profile,availability}=studyPreferencesSchema.parse(raw);
      const changesStudy = !sameStudyPreferences({...state.profile,...profile,name:state.profile.name,workSchedule:state.profile.workSchedule},
        availability,state.profile,state.availability);
      Object.assign(state.profile,profile);
      savePlanningAvailability(state,{availability},false);
      if (changesStudy) previewAfterEdit(state,'Study preferences and availability updated');
      return state.availability;
    }),
    updateAvailability: input => store.mutate(state => savePlanningAvailability(state,input))
  };
}
