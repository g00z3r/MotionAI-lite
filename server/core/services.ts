import { workloadServices } from '../features/academic/workloadServices';
import { inspectDocument } from '../features/academic/documentSearch';
import { editingServices } from '../features/academic/editing';
import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices, changedBlockDates, previewAfterEdit, syncStudySuggestions } from '../features/academic/services';
import { sameStudyPreferences } from '../../shared/studyWorkload';
import { accountabilityServices } from '../features/accountability/services';
import { savePlanningAvailability } from '../features/academic/planning';
import { addCommitmentToDraft, changeCommitment } from '../features/academic/commitments';
import { activityServices } from '../features/academic/activities';
import { syllabusServices } from '../features/academic/syllabusReview';
import { studyPreferencesSchema } from './validation';
import { structureServices } from '../features/academic/structures';
import { timetableServices } from '../features/academic/timetableImport';
import { semesterOnboardingServices } from '../features/academic/semesterOnboarding';
import { studyBlockServices } from '../features/academic/studyBlocks';
import { learningServices } from '../features/academic/learningGuidance';
import { aiAssistServices } from './aiAssist';
import { calendarIntegrationServices } from '../features/integrations/calendarImport';
import { lmsImportServices } from '../features/integrations/lmsImport';
import { connectionServices } from '../features/integrations/connections';
import { previewStudyWeek } from '../features/academic/studyPreview';
import { courseConsolidationServices } from '../features/academic/courseConsolidation';
export function createServices(store: Store): ApplicationServices {
  return { inspectDocument: input=>inspectDocument(store,input), setSimulatedClock: ({ now }) => store.setSimulatedClock(now), ...aiAssistServices(store), ...editingServices(store), ...workloadServices(store), ...academicServices(store), ...accountabilityServices(store), ...activityServices(store), ...syllabusServices(store), ...structureServices(store), ...timetableServices(store), ...calendarIntegrationServices(store), ...lmsImportServices(store), ...connectionServices(store), ...semesterOnboardingServices(store), ...studyBlockServices(store), ...learningServices(store),
    addCommitment: input => store.mutate(state => {
      const commitment = addCommitmentToDraft(state, input);
      previewAfterEdit(state, 'Commitment added: reconcile study time around fixed commitments',{repairDates:changedBlockDates(state,[],[commitment])});
      return commitment;
    }),
    editCommitment: input=>store.mutate(state=>changeCommitment(state,input)!),
    removeCommitment: ({id})=>store.mutate(state=>{changeCommitment(state,{id});return {removed:true};}),
    ...courseConsolidationServices(store),
    async getStudentContext() { return store.read(); },
    async getStudyPreview() { return previewStudyWeek(store.read()); },
    updateStudentProfile: ({ patch }) => store.mutate(state => {
      Object.assign(state.profile,patch);
      if(patch.preferredSessionMinutes!==undefined||patch.studyPreference!==undefined) previewAfterEdit(state,'Study preferences updated: preview future session allocations');
      return state.profile;
    }),
    saveStudyPreferences: raw => store.mutate(state=>{
      const {profile,availability}=studyPreferencesSchema.parse(raw);
      const normalizedPlanning = profile.studyPlanning
        ? { ...profile.studyPlanning, unscheduledSuggestions: state.profile.studyPlanning?.unscheduledSuggestions }
        : profile.studyPlanning;
      const changesStudy = !sameStudyPreferences({...state.profile,...profile,name:state.profile.name,workSchedule:state.profile.workSchedule,studyPlanning:normalizedPlanning},
        availability,state.profile,state.availability);
      Object.assign(state.profile,profile);
      savePlanningAvailability(state,{availability},false);
      if (changesStudy && state.profile.studyPlanning?.availabilityConfirmed) {
        syncStudySuggestions(state, 'Study hours and suggestions updated');
      } else if (changesStudy) {
        const repairDates = state.profile.studyPlanning?.mode === 'on-request'
          ? [...new Set(state.sessions.filter(item=>item.status==='planned' && item.date>=state.today).map(item=>item.date))]
          : undefined;
        previewAfterEdit(state,'Study preferences and availability updated',repairDates ? {repairDates} : {},true);
      }
      return state.availability;
    }),
    updateAvailability: input => store.mutate(state => savePlanningAvailability(state,input))
  };
}
