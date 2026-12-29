import { createHash } from 'node:crypto';
import ICAL from 'ical.js';
import { calendarDay } from '../../../shared/academicCalendar';
import { instant } from '../../../shared/calendarTime';
import type { ImportedCalendar, ImportedCalendarEvent } from '../../../shared/integrations';
import { ServiceError } from '../../core/errors';

export const calendarImportLimit = 500;
const iterationLimit = 24_000;
const maximumComponents = 25_000;
const zones: Record<string, string> = {
  'eastern standard time': 'America/Toronto',
  'central standard time': 'America/Winnipeg',
  'mountain standard time': 'America/Edmonton',
  'pacific standard time': 'America/Vancouver',
  'atlantic standard time': 'America/Halifax',
  'newfoundland standard time': 'America/St_Johns'
};

export function calendarDigest(...parts: string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

function sourceTime(value: ICAL.Time, event: ICAL.Event, fallback: string) {
  if (!value) throw new Error('Missing calendar time');
  if (!value.isDate && value.zone !== ICAL.Timezone.localTimezone) return value.toUnixTime() * 1000;
  const tzid = event.component.getFirstProperty('dtstart')?.getParameter('tzid');
  const name = typeof tzid === 'string' && !value.isDate ? tzid : fallback;
  const zone = zones[name.toLowerCase()] ?? name;
  const date = value.toString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || calendarDay(date, 0) !== date) throw new Error('Invalid calendar date');
  return instant(date, value.hour * 60 + value.minute, zone) + value.second * 1000;
}

function status(event: ICAL.Event) {
  return String(event.component.getFirstPropertyValue('status') ?? '').toUpperCase();
}

function parseCalendar(text: string, warnings: Set<string>) {
  const parse = (value: string) => {
    const root = new ICAL.Component(ICAL.parse(value));
    if (root.name !== 'vcalendar') throw new Error('Missing calendar');
    return root;
  };
  try { return parse(text); }
  catch {
    const events: string[] = [];
    const shell = text.replace(/^BEGIN:VEVENT\r?\n[\s\S]*?^END:VEVENT(?:\r?\n|$)/gim, event => {
      if (events.length >= maximumComponents) {
        throw new ServiceError('CALENDAR_TOO_LARGE', 'This calendar has too many entries. Export a smaller calendar.');
      }
      events.push(event.trimEnd());
      return '';
    });
    if (!events.length) throw new Error('Missing event blocks');
    const root = parse(shell);
    for (const event of events) {
      try {
        const child = parse('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n' + event + '\r\nEND:VCALENDAR').getFirstSubcomponent('vevent');
        if (!child) throw new Error('Missing event');
        root.addSubcomponent(child);
      } catch {
        warnings.add('Some calendar entries could not be read and were skipped.');
      }
    }
    return root;
  }
}

export function readCalendar(text: string, source: string, range: { start: string; end: string }, zone: string): ImportedCalendar {
  const warnings = new Set<string>();
  let root: ICAL.Component;
  try {
    root = parseCalendar(text.replace(/^\uFEFF/, ''), warnings);
  } catch (error) {
    if (error instanceof ServiceError) throw error;
    throw new ServiceError('INVALID_CALENDAR', 'This source did not return an iCalendar (.ics) calendar.');
  }
  const from = instant(range.start, 0, zone);
  const until = instant(calendarDay(range.end, 1), 0, zone);
  const events = new Map<string, ImportedCalendarEvent>();
  const series = new Map<string, { master?: ICAL.Event; exceptions: Map<string, ICAL.Event> }>();
  const components = root.getAllSubcomponents('vevent');
  if (components.length > maximumComponents) {
    throw new ServiceError('CALENDAR_TOO_LARGE', 'This calendar has too many entries. Export a smaller calendar.');
  }
  for (const component of components) {
    try {
      const event = new ICAL.Event(component, { exceptions: [] });
      if (typeof event.uid !== 'string' || !event.uid) {
        warnings.add('Calendar entries without a unique ID were skipped.');
        continue;
      }
      const group = series.get(event.uid) ?? { exceptions: new Map<string, ICAL.Event>() };
      const recurrenceId = event.recurrenceId?.toString();
      if (recurrenceId) {
        const earlier = group.exceptions.get(recurrenceId);
        if (!earlier || event.sequence >= earlier.sequence) group.exceptions.set(recurrenceId, event);
      } else if (!group.master || event.sequence >= group.master.sequence) {
        group.master = event;
      }
      series.set(event.uid, group);
    } catch {
      warnings.add('Some entries had unreadable calendar properties.');
    }
  }
  let remaining = iterationLimit;
  for (const { master, exceptions } of series.values()) {
    if (master && status(master) === 'CANCELLED') continue;
    try {
      const recurring = !!master?.isRecurring() || exceptions.size > 0;
      const insert = (item: ICAL.Event, startDate: ICAL.Time, endDate: ICAL.Time, occurrence?: ICAL.Time) => {
        if (status(item) === 'CANCELLED') return;
        const start = sourceTime(startDate, item, zone);
        const end = sourceTime(endDate, item, zone);
        if (end <= start || start >= until || end <= from) return;
        const id = calendarDigest(source, item.uid, occurrence?.toString() ?? '');
        const location = item.location?.trim().slice(0, 300);
        events.set(id, {
          id, title: item.summary?.trim().slice(0, 200) || master?.summary?.trim().slice(0, 200) || 'Calendar event',
          start: new Date(start).toISOString(), end: new Date(end).toISOString(), allDay: startDate.isDate,
          ...(location ? { location } : {}),
          ...(item.component.getFirstPropertyValue('transp') === 'TRANSPARENT' ? { transparent: true } : {})
        });
      };
      if (master?.isRecurring()) {
        const rules = master.component.getAllProperties('rrule');
        if (rules.some(rule => ['HOURLY', 'MINUTELY', 'SECONDLY'].includes((rule.getFirstValue() as ICAL.Recur).freq))) {
          warnings.add('Sub-daily repeating events were skipped.');
          continue;
        }
        for (const event of exceptions.values()) {
          if (status(event) !== 'CANCELLED') master.relateException(event);
        }
        const iterator = master.iterator();
        for (let occurrence = iterator.next(); occurrence && remaining > 0; occurrence = iterator.next()) {
          remaining--;
          if (sourceTime(occurrence, master, zone) >= until) break;
          const details = master.getOccurrenceDetails(occurrence);
          const removed = exceptions.get(occurrence.toString());
          if (!removed || status(removed) !== 'CANCELLED') insert(details.item, details.startDate, details.endDate, occurrence);
          if (events.size > calendarImportLimit) break;
        }
      } else if (master) {
        insert(master, master.startDate, master.endDate, recurring ? master.startDate : undefined);
      }
      // An override may move an occurrence into the term from outside the expansion window.
      for (const event of exceptions.values()) {
        if (status(event) !== 'CANCELLED') insert(event, event.startDate, event.endDate, event.recurrenceId);
      }
    } catch {
      warnings.add('Some entries have an unsupported or invalid clock time, time zone, or recurrence.');
    }
    if (remaining <= 0 || events.size > calendarImportLimit) {
      warnings.add('This calendar exceeded the review limit. Export a smaller calendar to see the remaining entries.');
      break;
    }
  }
  return {
    events: [...events.values()].sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title)).slice(0, calendarImportLimit),
    warnings: [...warnings]
  };
}
