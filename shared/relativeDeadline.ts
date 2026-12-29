import { activityAt, calendarDay, scheduleRepeatsOn } from './academicCalendar';
import type { AcademicActivity, DraftActivity, RelativeDeadline, SyllabusDraft } from './types';

export function relativeDeadlineLabel(rule: RelativeDeadline, formatDate: (date: string) => string): string {
  const meeting = rule.meeting ? rule.meeting[0].toUpperCase() + rule.meeting.slice(1) + ' day' : '';
  const week = rule.weekNumber ? 'week ' + rule.weekNumber : rule.weekOf ? 'week of ' + formatDate(rule.weekOf) :
    rule.weekText ? 'week of ' + rule.weekText : '';
  if (meeting) return week ? `${meeting} (${week})` : meeting;
  return week ? week[0].toUpperCase() + week.slice(1) : 'Date open';
}

export type DeadlineMeeting = DraftActivity | AcademicActivity;

export function relativeDeadlineDate(rule: RelativeDeadline, draft: SyllabusDraft, term: {start: string; end: string}, meetings: DeadlineMeeting[]) {
  if (!rule.weekOf || !rule.meeting) return undefined;
  const dateSet = new Set<string>();
  const end = calendarDay(rule.weekOf, 6);
  for (let date = rule.weekOf; date <= end; date = calendarDay(date, 1)) {
    if (date < term.start || date > term.end || draft.exceptions?.some(e => date >= e.startDate && date <= e.endDate)) continue;
    for (const meeting of meetings) {
      if ('include' in meeting && meeting.include === false) continue;
      const occurrence = activityAt({...meeting, id:meeting.id ?? '', courseId:'course'}, date);
      if (occurrence.kind === rule.meeting && occurrence.confirmed && !occurrence.optional && !occurrence.cancelled &&
          scheduleRepeatsOn(occurrence.schedule, date)) dateSet.add(date);
    }
  }
  return dateSet.size === 1 ? [...dateSet][0] : undefined;
}
