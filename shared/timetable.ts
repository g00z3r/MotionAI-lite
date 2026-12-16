import { classKinds } from './academicCalendar';
import type { SourceEvidence } from './types';

export type TimetableKind = typeof classKinds[number];
export interface TimetableFile { filename: string; base64: string }
export interface TimetableMeeting {
  id: string;
  code: string;
  name?: string;
  courseId?: string;
  kind: TimetableKind;
  section?: string;
  location?: string;
  delivery?: string;
  day?: number;
  start?: string;
  end?: string;
  recurrence?: { start: string; end?: string; interval: number; excluded?: string[] };
  evidence?: SourceEvidence;
  issues: string[];
  timing?: 'written' | 'grid';
  include: boolean;
  reviewed?: boolean;
  replaceId?: string;
  keepSeparate?: boolean;
}
export interface TimetableExtraction {
  meetings: TimetableMeeting[];
  warnings: string[];
  displayedWeek?: string;
}
export interface TimetableSelection {
  semesterId: string;
  sourceRevision: number;
  useSemesterDates: boolean;
  meetings: TimetableMeeting[];
}
export interface TimetableAction {
  id: string;
  status: 'add' | 'update' | 'keep' | 'review' | 'skip';
  message: string;
  replaceId?: string;
}
export interface TimetablePlan {
  actions: TimetableAction[];
  courses: string[];
  missing: string[];
  conflicts: string[];
  savedBreaks: { title: string; startDate: string; endDate: string }[];
}

export const timetableCodeKey = (code: string) => code.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
export function timetableMeetingKey(row: TimetableMeeting) {
  return JSON.stringify([row.courseId || timetableCodeKey(row.code), row.kind, row.section?.toUpperCase() || '',
    row.day, row.start, row.end, row.recurrence?.start, row.recurrence?.end, row.recurrence?.interval, row.recurrence?.excluded]);
}
