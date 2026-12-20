import { instant, localParts } from './calendarTime';
import type { LocalDate, Semester, Timestamp, WorkspaceClock } from './types';

export interface ResolvedClock {
  mode: 'live' | 'simulated';
  nowMs: number;
  nowIso: Timestamp;
  date: LocalDate;
  minutes: number;
  timezone: string;
}

export function resolveClock(timezone: string, clock?: WorkspaceClock, wallMs = Date.now()): ResolvedClock {
  if (clock?.mode === 'simulated' && clock.simulatedNow) {
    const parsed = Date.parse(clock.simulatedNow);
    if (Number.isFinite(parsed)) {
      const parts = localParts(parsed, timezone);
      return {
        mode: 'simulated',
        nowMs: parsed,
        nowIso: new Date(parsed).toISOString(),
        date: parts.date,
        minutes: parts.minutes,
        timezone
      };
    }
  }
  const parts = localParts(wallMs, timezone);
  return {
    mode: 'live',
    nowMs: wallMs,
    nowIso: new Date(wallMs).toISOString(),
    date: parts.date,
    minutes: parts.minutes,
    timezone
  };
}

export function initialCalendarDate(today: LocalDate, semester: Pick<Semester, 'start' | 'end'>): LocalDate {
  if (today < semester.start) return semester.start;
  if (today > semester.end) return semester.end;
  return today;
}

export function simulatedTimestampForDate(date: LocalDate, minutes: number, timezone: string): Timestamp {
  return new Date(instant(date, minutes, timezone)).toISOString();
}
