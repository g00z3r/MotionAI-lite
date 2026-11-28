import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices } from '../features/academic/services';
import { accountabilityServices } from '../features/accountability/services';
export function createServices(store: Store): ApplicationServices {
  return { ...academicServices(store), ...accountabilityServices(store),
    async getStudentContext() { return store.read(); },
    updateStudentProfile: ({ patch }) => store.mutate(state => Object.assign(state.profile, patch)),
    updateAvailability: ({ availability }) => store.mutate(state => { state.availability = availability; return availability; })
  };
}
