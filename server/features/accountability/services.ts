// Developer C owns this file. Scheduling stays in B's academic services.
import { randomUUID } from 'node:crypto';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext, StudyLog, StudyReport } from '../../../shared/types';
import type { Store } from '../../core/store';
import { requireRecord, ServiceError } from '../../core/errors';
import { preview } from '../academic/services';
export function recordStudy(state: StudentContext, input: StudyReport): StudyLog {
  const session = requireRecord(state.sessions.find(s => s.id === input.sessionId), 'Session');
  if (session.date > state.today) throw new ServiceError('FUTURE_SESSION', 'Advance the demo date before logging a future session.');
  if (session.status !== 'planned') throw new ServiceError('ALREADY_LOGGED', 'This session already has a study result.');
  session.status = input.status;
  if (input.confidence !== undefined) requireRecord(state.courses.find(c => c.id === session.courseId), 'Course').confidence = input.confidence;
  const log: StudyLog = { ...input, id: randomUUID(), date: state.today };
  state.logs.push(log);
  return log;
}
export function accountabilityServices(store: Store): Pick<ApplicationServices, 'logStudySession' | 'submitCheckIn' | 'getDailyBriefing'> {
  return {
    logStudySession: input => store.mutate(state => recordStudy(state, input)),
    submitCheckIn: input => store.mutate(state => {
      if (input.date !== state.today) throw new ServiceError('INVALID_DATE', 'Check in for the simulated current date.');
      if (new Set(input.reports.map(r => r.sessionId)).size !== input.reports.length) throw new ServiceError('DUPLICATE_REPORT', 'Report each session once.');
      input.reports.forEach(report => recordStudy(state, report));
      for (const [id, confidence] of Object.entries(input.confidence)) requireRecord(state.courses.find(c => c.id === id), 'Course').confidence = confidence;
      const checkIn = { id: randomUUID(), date: input.date, confidence: input.confidence, note: input.note };
      state.checkIns.push(checkIn);
      return { checkIn, proposal: preview(state, 'Mock adaptation after evening check-in') };
    }),
    async getDailyBriefing({ date }) {
      const state = store.read();
      const plannedMinutes = state.sessions.filter(s => s.date === date && s.status === 'planned').reduce((n,s) => n+s.durationMinutes,0);
      const completedMinutes = state.logs.filter(l => l.date === date).reduce((n,l) => n+l.actualMinutes,0);
      return { id: `briefing-${date}`, date, plannedMinutes, completedMinutes, text: `${state.profile.name.split(' ')[0]}, you have ${plannedMinutes} minutes planned and ${completedMinutes} minutes logged today. Start with ${[...state.courses].sort((a,b) => a.confidence-b.confidence)[0]?.name || 'adding a course'}.` };
    }
  };
}
