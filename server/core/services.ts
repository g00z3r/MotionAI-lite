import { randomUUID } from 'node:crypto';
import { commitmentInput } from './validation';
import { ServiceError } from './errors';
import { editingServices } from '../features/academic/editing';
import type { ApplicationServices } from '../../shared/services';
import type { Store } from './store';
import { academicServices } from '../features/academic/services';
import { accountabilityServices } from '../features/accountability/services';
export function createServices(store: Store): ApplicationServices {
  return { ...editingServices(store), ...academicServices(store), ...accountabilityServices(store),
    async addCommitment(input) { const validated=commitmentInput.parse(input); return store.mutate(state=>{ const commitment={id:randomUUID(),...validated};state.commitments.push(commitment);return commitment; }); },
    async getStudentContext() { return store.read(); },
    updateStudentProfile: ({ patch }) => store.mutate(state => Object.assign(state.profile, patch)),
    updateAvailability: ({ availability }) => store.mutate(state => { if(new Set(availability.map(a=>a.id)).size!==availability.length)throw new ServiceError('INVALID_INPUT','Availability IDs must be unique.'); for(const a of availability){if(a.startTime>=a.endTime||availability.some(b=>b.id!==a.id&&b.weekday===a.weekday&&a.startTime<b.endTime&&b.startTime<a.endTime))throw new ServiceError('INVALID_INPUT','Availability ranges must not overlap and must end after they start.');} state.availability = availability; return availability; })
  };
}
