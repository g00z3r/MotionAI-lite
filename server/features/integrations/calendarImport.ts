import { randomUUID } from 'node:crypto';
import { localParts, overlapsLocalDates } from '../../../shared/calendarTime';
import type { CalendarImportPreview, CalendarImportReceipt, ImportedCalendar, ImportedCalendarEvent } from '../../../shared/integrations';
import type { ApplicationServices } from '../../../shared/services';
import type { Commitment, StudentContext } from '../../../shared/types';
import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import { timetableCodeKey, type TimetableExtraction, type TimetableMeeting } from '../../../shared/timetable';
import { ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';
import { addCommitmentToDraft, changeCommitment } from '../academic/commitments';
import { changedBlockDates, previewAfterEdit } from '../academic/services';
import { clock, meetingFromText } from '../academic/timetableText';
import { fetchCalendar } from './calendarFeed';
import { calendarDigest, readCalendar } from './calendarIcs';
import { calendarSelectionSchema, calendarSourceSchema, timetableFeedSchema } from './calendarSchemas';

const previews = new Map<string, { value: CalendarImportPreview; storeKey: string; expires: number; connectionId?: string }>();
const lifetime = 15 * 60_000;
const previewLimit = 32;
const sameEvent = (a: ImportedCalendarEvent, b: ImportedCalendarEvent) =>
  a.title === b.title && a.start === b.start && a.end === b.end && a.allDay === b.allDay &&
  a.location === b.location && a.transparent === b.transparent;

function asCommitment(event: ImportedCalendarEvent): Omit<Commitment, 'id'> {
  return { title: event.title, start: event.start, end: event.end, allDay: event.allDay, category: 'personal' };
}

function manualChange(saved: CalendarImportReceipt, commitment?: Commitment) {
  return saved.mode === 'busy' && (!commitment || commitment.title !== saved.event.title ||
    commitment.start !== saved.event.start || commitment.end !== saved.event.end ||
    !!commitment.allDay !== saved.event.allDay || commitment.category !== 'personal');
}

function verify(state: StudentContext, preview: CalendarImportPreview) {
  if (state.semester.id !== preview.semesterId || state.revision !== preview.sourceRevision) {
    throw new ServiceError('STALE', 'The semester changed. Refresh the calendar review before saving.');
  }
}

export function stageCalendarReview(store: Store, state: StudentContext, sourceName: string, data: ImportedCalendar, connectionId?: string): CalendarImportPreview {
  const saved = new Map((state.calendarImports ?? []).map(receipt => [receipt.event.id, receipt.event]));
  const value: CalendarImportPreview = {
    id: randomUUID(), semesterId: state.semester.id, sourceRevision: state.revision, sourceName,
    events: data.events.map(event => {
      const prior = saved.get(event.id);
      return { ...event, status: prior ? sameEvent(prior, event) ? 'saved' : 'changed' : 'add' };
    }),
    warnings: data.warnings
  };
  verify(store.scope(state.semester.id).read(), value);
  const now = Date.now();
  for (const [key, entry] of previews) if (entry.expires <= now) previews.delete(key);
  if (previews.size >= previewLimit) previews.delete(previews.keys().next().value!);
  previews.set(value.id, { value, storeKey: store.uploadDirectory, expires: now + lifetime, connectionId });
  return value;
}

export function timetableFromCalendar(data: ImportedCalendar, source: string, zone: string): TimetableExtraction {
  const warnings = new Set(data.warnings);
  const meetings: TimetableMeeting[] = [];
  const series = new Map<string, { row: TimetableMeeting; dates: Set<string> }>();
  for (const event of data.events) {
    const start = localParts(Date.parse(event.start), zone);
    const end = localParts(Date.parse(event.end), zone);
    const base = meetingFromText(event.id, event.title, {
      page: 1, text: [event.title, event.location].filter(Boolean).join('\n'), method: 'row', locator: 'Calendar feed'
    });
    if (event.allDay || start.date !== end.date || start.minutes >= end.minutes) {
      warnings.add('All-day and overnight items can be reviewed under Settings → Integrations → Calendar file or link.');
      continue;
    }
    const issues = base.issues.filter(issue => !issue.includes('time range') && !issue.includes('day heading'));
    const row: TimetableMeeting = {
      ...base, location: event.location, day: calendarWeekday(start.date), start: clock(start.minutes), end: clock(end.minutes),
      recurrence: { start: start.date, end: start.date, interval: 1 }, timing: 'written', issues, include: !!base.code && !issues.length
    };
    if (!row.include) {
      if (!row.code) warnings.add('Calendar events without a recognizable course code need a course selected in review.');
      meetings.push(row);
      continue;
    }
    const key = JSON.stringify([timetableCodeKey(row.code), row.kind, row.section, row.day, row.start, row.end, row.location, event.title]);
    const group = series.get(key) ?? { row, dates: new Set<string>() };
    group.dates.add(start.date);
    series.set(key, group);
  }
  for (const [key, { row, dates }] of series) {
    const ordered = [...dates].sort();
    const start = ordered[0], end = ordered.at(-1)!;
    const excluded = [];
    for (let date = start; date <= end; date = calendarDay(date, 7)) if (!dates.has(date)) excluded.push(date);
    // Store only a pattern that reproduces the observed meetings, including skipped weeks.
    meetings.push({ ...row, id: calendarDigest(source, key, ...ordered), recurrence: { start, end, interval: 1, excluded } });
  }
  if (meetings.length > 300) warnings.add('Only 300 class meetings or patterns can be reviewed at once.');
  return { meetings: meetings.slice(0, 300), warnings: [...warnings] };
}

export function calendarIntegrationServices(store: Store): Pick<ApplicationServices, 'previewCalendarImport' | 'confirmCalendarImport' | 'extractTimetableFeed'> {
  return {
    async extractTimetableFeed(raw): Promise<TimetableExtraction> {
      const input = timetableFeedSchema.parse(raw);
      const state = store.read();
      const term = store.scope(state.semester.id);
      const feed = await fetchCalendar(input.url);
      term.read();
      const zone = state.profile.timezone;
      const source = calendarDigest(feed.url);
      return timetableFromCalendar(readCalendar(feed.text, source, state.semester, zone), source, zone);
    },
    async previewCalendarImport(raw) {
      const source = calendarSourceSchema.parse(raw);
      const state = store.read();
      const feed = 'url' in source ? await fetchCalendar(source.url) : undefined;
      const sourceName = 'filename' in source ? source.filename : feed!.host;
      const text = 'base64' in source ? Buffer.from(source.base64, 'base64').toString('utf8') : feed!.text;
      const data = readCalendar(text, feed ? calendarDigest(feed.url) : 'ics-file', state.semester, state.profile.timezone);
      return stageCalendarReview(store, state, sourceName, data);
    },
    async confirmCalendarImport(raw) {
      const input = calendarSelectionSchema.parse(raw);
      const entry = previews.get(input.previewId);
      if (!entry || entry.storeKey !== store.uploadDirectory || entry.expires <= Date.now() ||
        entry.value.semesterId !== input.semesterId || entry.value.sourceRevision !== input.sourceRevision) {
        throw new ServiceError('STALE', 'Open a fresh calendar review before saving.');
      }
      const lookup = new Map(entry.value.events.map(event => [event.id, event]));
      const selected = input.eventIds.map(id => {
        const item = lookup.get(id);
        if (!item) throw new ServiceError('INVALID_INPUT', 'Select events from this calendar review.');
        const { status: _status, ...event } = item;
        return event;
      });
      const result = await store.mutate(state => {
        verify(state, entry.value);
        const receipts = new Map((state.calendarImports ?? []).map(receipt => [receipt.event.id, receipt]));
        const before: Commitment[] = [], after: Commitment[] = [];
        let saved = 0, skipped = 0;
        for (const event of selected) {
          const previous = receipts.get(event.id);
          if (previous && sameEvent(previous.event, event) && previous.mode === input.mode) continue;
          const commitment = state.commitments.find(item => item.id === previous?.commitmentId);
          const zone = state.profile.timezone;
          const earliest = state.today > state.semester.start ? state.today : state.semester.start;
          const firstDay = localParts(Date.parse(event.start), zone).date;
          const lastDay = localParts(Date.parse(event.end) - 1, zone).date;
          if ((previous && manualChange(previous, commitment)) ||
            (commitment && localParts(Date.parse(commitment.start), zone).date < earliest) ||
            !overlapsLocalDates(event.start, event.end, state.semester.start, state.semester.end, zone) ||
            (input.mode === 'busy' && (firstDay < earliest || lastDay > state.semester.end || event.transparent ||
              state.commitments.some(saved => saved.id !== commitment?.id && saved.start === event.start && saved.end === event.end && saved.title === event.title)))) {
            skipped++;
            continue;
          }
          if (commitment) before.push(commitment);
          let active: Commitment | undefined;
          if (input.mode === 'busy') {
            active = commitment ? changeCommitment(state, { ...asCommitment(event), id: commitment.id }, false) : addCommitmentToDraft(state, asCommitment(event));
            if (active) after.push(active);
          } else if (commitment) {
            changeCommitment(state, { id: commitment.id }, false);
          }
          receipts.set(event.id, { event, mode: input.mode, commitmentId: active?.id });
          saved++;
        }
        state.calendarImports = [...receipts.values()];
        if (entry.connectionId && saved && !state.integrationsActivated?.includes(entry.connectionId)) {
          (state.integrationsActivated ??= []).push(entry.connectionId);
        }
        if (before.length || after.length) {
          previewAfterEdit(state, 'Calendar import: review study around connected events', { repairDates: changedBlockDates(state, before, after) });
        }
        return { saved, skipped };
      });
      previews.delete(input.previewId);
      return result;
    }
  };
}
