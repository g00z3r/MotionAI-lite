import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { calendarWeekday } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import { studyCapacity } from '../../../shared/studyCapacity';
import type { StudentContext } from '../../../shared/types';
import { EntryRow, entryTime, entryTitle, type CalendarDay, type EventStart } from './Planner';
import type { CalendarEntry } from './calendarLayout';
import { useAdaptiveMotion } from './useAdaptiveMotion';
import { clockLabel, clockMinute, longDate, shortDate } from './workspaceDates';

const hourHeight = 60;
const height = (minutes: number) => minutes * hourHeight / 60;
const hours = Array.from({ length: 24 }, (_, index) => index);
type Drag = { entry: CalendarEntry; mode: 'move' | 'resize'; offset: number };
type Drop = { date: string; start: number; end: number };

function useCurrentTime(timezone: string) {
  const [now, setNow] = useState(() => localParts(Date.now(), timezone));
  useEffect(() => {
    const update = () => setNow(localParts(Date.now(), timezone));
    update();
    const timer = window.setInterval(update, 60000);
    return () => clearInterval(timer);
  }, [timezone]);
  return now;
}

export function HourlyCalendar({ s, days, availability, visibility, addEvent, selectEntry, moveStudy, openDay }: {
  s: StudentContext; days: CalendarDay[]; availability: boolean; visibility: string; addEvent: (start: EventStart) => void;
  selectEntry: (entry: CalendarEntry) => void; moveStudy: (id: string, date: string, minute: number) => void;
  openDay?: (date: string) => void;
}) {
  const zone = s.profile.timezone;
  const now = useCurrentTime(zone);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Drop | null>(null);
  const [untimedDate, setUntimedDate] = useState('');
  const first = days[0].date;
  const week = days.length > 1;
  const latestDays = useRef(days);
  latestDays.current = days;
  useAdaptiveMotion(root, String(s.revision), first + ':' + days.length + ':' + visibility);
  const ranges = useMemo(() => days.map(({ date }) => {
    if (!availability || date < s.semester.start || date > s.semester.end) return [];
    const manual = s.availability.filter(window => window.weekday === calendarWeekday(date)).map(window => ({
      start: clockMinute(window.startTime), end: clockMinute(window.endTime), derived: false
    }));
    const derived = s.profile.classGapStudy?.enabled ? studyCapacity(s, date).derived : [];
    return [...manual, ...derived.map(slot => ({
      start: localParts(slot.start, zone).minutes, end: localParts(slot.end, zone).minutes, derived: true
    }))];
  }), [availability, days, s, zone]);
  const courses = useMemo(() => new Map(s.courses.map(c => [c.id, c.code])), [s.courses]);
  useLayoutEffect(() => {
    const earliest = Math.min(...latestDays.current.flatMap(day => day.entries.flatMap(entry => entry.block ? [entry.block.start] : [])));
    if (scroll.current) scroll.current.scrollTop = height(Math.max(0, Math.min(9 * 60, Math.floor(earliest / 60) * 60 - 60)));
  }, [first, week]);

  const editable = (date: string) => date >= s.today && date >= s.semester.start && date <= s.semester.end;
  const position = (event: MouseEvent<HTMLDivElement>) =>
    Math.floor((event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60) / 15) * 15;
  function begin(event: DragEvent<HTMLElement>, entry: CalendarEntry, mode: Drag['mode']) {
    const offset = mode === 'move' ? (event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60) : 0;
    drag.current = { entry, mode, offset };
    event.dataTransfer.setData('text/plain', entry.title);
    event.dataTransfer.effectAllowed = 'move';
  }
  function clear() {
    drag.current = null;
    setPreview(null);
  }
  function target(event: DragEvent<HTMLDivElement>, date: string): Drop | null {
    const active = drag.current;
    if (!active || !editable(date) || active.mode === 'resize' && date !== active.entry.date) return null;
    const block = active.entry.block!;
    const minute = (event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60);
    if (active.mode === 'resize') {
      const end = Math.min(1440, Math.max(block.start + 15, Math.round(minute / 15) * 15));
      return { date, start: block.start, end };
    }
    const duration = block.end - block.start;
    const start = Math.max(0, Math.min(1440 - duration, Math.round((minute - active.offset) / 15) * 15));
    return { date, start, end: start + duration };
  }
  const hasUntimed = days.some(day => day.entries.some(entry => !entry.block));
  return <div className="calendar-grid-scroll" ref={scroll} tabIndex={0} role="region" aria-label={week ? 'Weekly time grid' : 'Daily time grid'}>
    <div className={'time-calendar ' + (week ? 'time-week' : 'time-day')} ref={root}>
      <div className="time-calendar-head">
        <div className="time-grid header-grid">
          <span className="time-zone" title={zone}>{new Intl.DateTimeFormat('en-CA', { timeZone: zone, timeZoneName: 'short' })
            .formatToParts(instant(first, 720, zone)).find(part => part.type === 'timeZoneName')?.value}</span>
          {days.map(({ date }) => <div key={date} className="time-date">
            {openDay ? <button aria-current={date === s.today ? 'date' : undefined} onClick={() => openDay(date)}>{shortDate(date)}</button> : <strong>{shortDate(date)}</strong>}
          </div>)}
        </div>
        {hasUntimed && <div className="time-grid untimed-grid">
          <span className="time-zone">Untimed</span>
          {days.map(({ date, entries }) => {
            const untimed = entries.filter(entry => !entry.block);
            return <div className="untimed-cell" key={date}>
              {untimed.slice(0, week ? 2 : undefined).map(entry => <button key={entry.type + entry.id}
                className={'untimed-entry entry-' + entry.type} onClick={() => selectEntry(entry)}
                aria-label={entry.label + ' · ' + entryTitle(entry, courses.get(entry.courseId || ''))}>
                {entry.label} · {entryTitle(entry, courses.get(entry.courseId || ''))}
              </button>)}
              {week && untimed.length > 2 && <button className="text-button" aria-expanded={untimedDate === date}
                onClick={() => setUntimedDate(untimedDate === date ? '' : date)}>+{untimed.length - 2} more</button>}
            </div>;
          })}
        </div>}
        {hasUntimed && days.find(day => day.date === untimedDate)?.entries.filter(entry => !entry.block).slice(2).map(entry =>
          <EntryRow key={entry.type + entry.id} entry={entry} code={courses.get(entry.courseId || '')} open={() => selectEntry(entry)}/>)}
      </div>
      <div className="time-grid time-grid-body">
        <div className="tick-labels" aria-hidden="true">{hours.map(hour => <span key={hour} style={{ top: height(hour * 60) }}>{clockLabel(hour * 60).replace(':00', '')}</span>)}</div>
        {days.map(({ date, entries }, index) => <div key={date} className={'time-column' + (date === s.today ? ' selected-day' : '')}
          data-calendar-date={date} aria-label={longDate(date)} style={{ height: height(1440) }}
          onClick={event => {
            if (editable(date) && !(event.target as HTMLElement).closest('button')) {
              addEvent({ date, minute: Math.max(0, Math.min(1425, position(event))) });
            }
          }}
          onDragOver={event => {
            const next = target(event, date);
            if (!next) {
              setPreview(null);
              return;
            }
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            setPreview(previous => previous?.date === next.date && previous.start === next.start && previous.end === next.end ? previous : next);
          }}
          onDrop={event => {
            const active = drag.current;
            const next = target(event, date);
            clear();
            if (!active || !next) return;
            event.preventDefault();
            if (active.mode === 'move') {
              if (date !== active.entry.date || next.start !== active.entry.block!.start) moveStudy(active.entry.id, date, next.start);
            } else if (next.end !== active.entry.block!.end) {
              addEvent({ date, commitmentId: active.entry.id, endMinute: next.end });
            }
          }}>
          {ranges[index].map(({ start, end, derived }) => <div className={'availability-band' + (derived ? ' class-gap' : '')}
            role="img" aria-label={(derived ? 'Study between classes ' : 'Study availability ') + clockLabel(start) + ' to ' + clockLabel(end)}
            key={String(derived) + start + ':' + end} style={{ top: height(start), height: height(end - start) }}/>)}
          {entries.flatMap(entry => {
            if (!entry.block) return [];
            const { start, end, lane, lanes } = entry.block;
            const canMove = entry.type === 'study' && !entry.result && editable(date);
            const commitment = entry.block.event && s.commitments.find(item => item.id === entry.id);
            const canResize = !!commitment && editable(date) && localParts(Date.parse(commitment.start), zone).date === date
              && localParts(Date.parse(commitment.end) - 1, zone).date === date;
            const title = entryTitle(entry, courses.get(entry.courseId || ''));
            const details = entry.label + ' · ' + entryTime(entry) + (entry.result ? ' · ' + entry.result : '');
            return <div className={'time-event entry-' + entry.type + (entry.result ? ' event-' + entry.result : '')}
              data-motion-id={entry.type + ':' + entry.id + (entry.block.event ? ':' + date : '')}
              data-motion-version={[title, start, end, lane, lanes, entry.result].join(':')}
              key={entry.type + entry.id} style={{ top: height(start) + 1, height: Math.max(13, height(end - start) - 2),
                left: 'calc(' + lane / lanes * 100 + '% + 2px)', width: 'calc(' + 100 / lanes + '% - 4px)' }}>
              <button className="time-event-body" aria-label={title + ' · ' + details} title={title + ' · ' + details}
                onClick={() => selectEntry(entry)} draggable={canMove}
                onDragStart={canMove ? event => begin(event, entry, 'move') : undefined} onDragEnd={clear}>
                <strong>{title}</strong>{end - start >= 30 && <small>{entry.label} · {clockLabel(start)}{entry.result && ' · ' + entry.result}</small>}
              </button>
              {canResize && end - start >= 45 && <button type="button" className="resize-event"
                aria-label={'Change end time for ' + entry.title} title="Drag to change end time, or select to edit"
                draggable onDragStart={event => begin(event, entry, 'resize')} onDragEnd={clear}
                onClick={() => addEvent({ date, commitmentId: entry.id })}/>}
            </div>;
          })}
          {date === now.date && <div className="now-line" role="img" aria-label={'Current time ' + clockLabel(now.minutes)} style={{ top: height(now.minutes) }}/>}
          {preview?.date === date && <div className="time-drop-preview" style={{ top: height(preview.start), height: height(preview.end - preview.start) }}>
            {clockLabel(preview.start)}–{clockLabel(preview.end)}
          </div>}
        </div>)}
      </div>
    </div>
  </div>;
}
