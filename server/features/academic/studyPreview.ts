import { calendarDay } from '../../../shared/academicCalendar';
import { resolveClock } from '../../../shared/clock';
import { defaultStudyPlanning } from '../../../shared/studyWorkload';
import type { StudentContext, StudySession } from '../../../shared/types';
import { allocate, preferredStudyStart } from './engine';

export function previewStudyWeek(state: StudentContext): StudySession[] {
  const settings = state.profile.studyPlanning;
  if (!state.courses.length || state.availability.length || settings?.availabilityConfirmed ||
      (settings && settings.mode !== 'timed')) return [];
  const through = calendarDay(state.today, 13);
  if (through < state.semester.start || state.today > state.semester.end) return [];

  const zone = state.profile.timezone;
  const clock = resolveClock(zone, state.clock);
  const notBefore = clock.date === state.today ? Math.ceil(clock.nowMs / 900_000) * 900_000 : undefined;
  const preferred = preferredStudyStart(state);
  const time = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const originalIds = new Set(state.sessions.map(session => session.id));
  const preview: StudentContext = {
    ...state,
    profile: { ...state.profile, studyPlanning: { ...(settings ?? defaultStudyPlanning), mode: 'timed', optionalReview: false } },
    availability: Array.from({ length: 7 }, (_, index) => ({
      id: 'preview-' + index, weekday: index + 1,
      startTime: time(Math.max(0, preferred - 90)), endTime: time(Math.min(1440, preferred + 150))
    })),
    sessions: state.sessions.map(session => session.status === 'planned' && session.mode === 'timed'
      ? { ...session, userPlaced: true } : session)
  };
  return allocate(preview, state.today, through, {}, undefined, notBefore).sessions.filter(session =>
    session.mode === 'timed' && session.status === 'planned' && !originalIds.has(session.id) &&
    session.durationMinutes >= 15 && !state.sessions.some(existing => existing.mode === 'timed' &&
      existing.status !== 'missed' && existing.start < session.end && existing.end > session.start)
  );
}
