import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { calendarWeekday } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import { studyCapacity } from '../../../shared/studyCapacity';
import type { StudentContext } from '../../../shared/types';
import { EntryRow, entryClass, entryStyle, entryTime, entryTitle, type CalendarDay, type EventStart } from './Planner';
import type { CalendarEntry } from './calendarLayout';
import { useAdaptiveMotion } from './useAdaptiveMotion';
import { clockLabel, clockMinute, longDate, shortDate } from './workspaceDates';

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

export function HourlyCalendar({ s, days, availability, visibility, timeline, addEvent, selectEntry, moveStudy, openDay }: {
  s: StudentContext; days: CalendarDay[]; availability: boolean; visibility: string; timeline: 'focus' | 'full'; addEvent: (start: EventStart) => void;
  selectEntry: (entry: CalendarEntry) => void; moveStudy: (id: string, date: string, minute: number) => void;
  openDay?: (date: string) => void;
}) {
  const zone = s.profile.timezone;
  const now = useCurrentTime(zone);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const [usableHeight, setUsableHeight] = useState(440);
  const drag = useRef<Drag | null>(null);
  const [preview, setPreview] = useState<Drop | null>(null);
  const [untimedDate, setUntimedDate] = useState('');
  const [recommendationsDate, setRecommendationsDate] = useState('');
  const blocks = days.flatMap(day => day.entries.flatMap(entry => entry.block ? [entry.block] : []));
  const earliest = Math.min(9 * 60, ...blocks.map(block => block.start));
  const latest = Math.max(17 * 60, ...blocks.map(block => block.end));
  const firstMinute = timeline === 'full' ? 0 : Math.max(0, Math.floor(earliest / 60) * 60 - 60);
  const lastMinute = timeline === 'full' ? 1440 : Math.min(1440, Math.ceil(latest / 60) * 60 + 60);
  const shortBlocks = blocks.filter(block => block.end - block.start <= 30).length;
  const dense = shortBlocks > 2 || blocks.some(block => block.lanes > 2);
  const hourHeight = timeline === 'full' ? 60 : Math.max(dense ? 56 : 36,
    Math.min(76, Math.floor(usableHeight / ((lastMinute - firstMinute) / 60))));
  const height = (minutes: number) => minutes * hourHeight / 60;
  const top = (minute: number) => height(minute - firstMinute);
  const tickMinutes = Array.from({length:(lastMinute-firstMinute)/60}, (_, i) => firstMinute + i*60);
  const first = days[0].date;
  const week = days.length > 1;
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
    const viewport = scroll.current, head = header.current;
    if (!viewport || !head) return;
    const measure = () => setUsableHeight(Math.max(0, viewport.clientHeight - head.offsetHeight - 2));
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(head);
    measure();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = timeline === 'full' ? Math.max(0, earliest - 60) : 0;
  }, [first, week, timeline, earliest]);

  const editable = (date: string) => date >= s.today && date >= s.semester.start && date <= s.semester.end;
  const position = (event: MouseEvent<HTMLDivElement>) =>
    firstMinute + Math.floor((event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60) / 15) * 15;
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
    const minute = firstMinute + (event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60);
    if (active.mode === 'resize') {
      const end = Math.min(lastMinute, Math.max(block.start + 15, Math.round(minute / 15) * 15));
      return { date, start: block.start, end };
    }
    const duration = block.end - block.start;
    const start = Math.max(firstMinute, Math.min(lastMinute - duration, Math.round((minute - active.offset) / 15) * 15));
    return { date, start, end: start + duration };
  }
  const untimed = (entry: CalendarEntry) => !entry.block && entry.type !== 'study';
  const suggestions = (entry: CalendarEntry) => !entry.block && entry.type === 'study';
  const hasUntimed = days.some(day => day.entries.some(untimed));
  const hasSuggestions = days.some(day => day.entries.some(suggestions));
  const selectedSuggestions = days.find(day => day.date === recommendationsDate)?.entries.filter(suggestions) ?? [];
  return <div className="calendar-grid-scroll" ref={scroll} tabIndex={0} role="region" aria-label={week ? 'Weekly time grid' : 'Daily time grid'}>
    <div className={'time-calendar ' + (week ? 'time-week' : 'time-day')} ref={root} style={{'--calendar-hour':height(60)+'px'} as React.CSSProperties}>
      <div className="time-calendar-head" ref={header}>
        <div className="time-grid header-grid">
          <span className="time-zone" title={zone}>{new Intl.DateTimeFormat('en-CA', { timeZone: zone, timeZoneName: 'short' })
            .formatToParts(instant(first, 720, zone)).find(part => part.type === 'timeZoneName')?.value}</span>
          {days.map(({ date }) => <div key={date} className="time-date">
            {openDay ? <button aria-current={date === s.today ? 'date' : undefined} onClick={() => openDay(date)}>{shortDate(date)}</button> : <strong>{shortDate(date)}</strong>}
          </div>)}
        </div>
        {hasUntimed && <div className="time-grid untimed-grid">
          <span className="time-zone">All day / due</span>
          {days.map(({ date, entries }) => {
            const items = entries.filter(untimed);
            return <div className="untimed-cell" key={date}>
              {items.slice(0, 2).map(entry => <button key={entry.type + entry.id}
                className={'untimed-entry ' + entryClass(entry)} style={entryStyle(entry)} onClick={() => selectEntry(entry)}
                aria-label={entry.label + ' · ' + entryTitle(entry, courses.get(entry.courseId || ''))}>
                {entry.label} · {entryTitle(entry, courses.get(entry.courseId || ''))}
              </button>)}
              {items.length > 2 && <button className="text-button" aria-expanded={untimedDate === date}
                onClick={() => setUntimedDate(untimedDate === date ? '' : date)}>+{items.length - 2} more</button>}
            </div>;
          })}
        </div>}
        {hasUntimed && days.find(day => day.date === untimedDate)?.entries.filter(untimed).slice(2).map(entry =>
          <EntryRow key={entry.type + entry.id} entry={entry} code={courses.get(entry.courseId || '')} open={() => selectEntry(entry)}/>)}
        {hasSuggestions && <div className="time-grid recommendation-grid">
          <span className="time-zone">Plan</span>
          {days.map(({date,entries}) => {
            const items = entries.filter(suggestions);
            const minutes = items.filter(entry => !entry.result).reduce((sum, entry) => sum + (entry.duration ?? 0), 0);
            return <div className="untimed-cell" key={date}>{items.length > 0 && <button type="button"
              className="day-recommendations" aria-expanded={date === recommendationsDate}
              aria-label={shortDate(date) + ' academic plan, ' + minutes + ' minutes'}
              onClick={() => setRecommendationsDate(date === recommendationsDate ? '' : date)}>
              {minutes ? minutes + ' min planned' : 'Study history'} <span aria-hidden="true">⌄</span>
            </button>}</div>;
          })}
        </div>}
      </div>
      {selectedSuggestions.length > 0 && <section className="calendar-recommendations" aria-label={'Academic plan for ' + shortDate(recommendationsDate)}>
        {selectedSuggestions.map(entry => <EntryRow key={entry.id} entry={entry} code={courses.get(entry.courseId || '')}
          open={() => selectEntry(entry)}/>)}
      </section>}
      <div className="time-grid time-grid-body">
        <div className="tick-labels" aria-hidden="true">{tickMinutes.map(minute => <span key={minute} style={{ top: top(minute) }}>{clockLabel(minute).replace(':00', '')}</span>)}</div>
        {days.map(({ date, entries }, index) => <div key={date} className={'time-column' + (date === s.today ? ' selected-day' : '')}
          data-calendar-date={date} aria-label={longDate(date)} style={{ height: height(lastMinute - firstMinute) }}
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
          {ranges[index].map(({start,end,derived}) => ({start:Math.max(start,firstMinute),end:Math.min(end,lastMinute),derived}))
            .filter(({start,end}) => start < end).map(({ start, end, derived }) => <div className={'availability-band' + (derived ? ' class-gap' : '')}
            role="img" aria-label={(derived ? 'Study between classes ' : 'Study availability ') + clockLabel(start) + ' to ' + clockLabel(end)}
            key={String(derived) + start + ':' + end} style={{ top: top(start), height: height(end - start) }}/>)}
          {entries.flatMap(entry => {
            if (!entry.block) return [];
            const { start, end, lane, lanes } = entry.block;
            const canMove = entry.type === 'study' && !entry.result && editable(date);
            const commitment = entry.block.event && s.commitments.find(item => item.id === entry.id);
            const canResize = !!commitment && editable(date) && localParts(Date.parse(commitment.start), zone).date === date
              && localParts(Date.parse(commitment.end) - 1, zone).date === date;
            const title = entryTitle(entry, courses.get(entry.courseId || ''));
            const details = entry.label + ' · ' + entryTime(entry) + (entry.result ? ' · ' + entry.result : '');
            return <div className={'time-event ' + entryClass(entry) + (entry.result ? ' event-' + entry.result : '')}
              data-motion-id={entry.type + ':' + entry.id + (entry.block.event ? ':' + date : '')}
              data-motion-version={[title, start, end, lane, lanes, entry.result].join(':')}
              key={entry.type + entry.id} style={{ ...entryStyle(entry), top: top(start) + 1, height: Math.max(14, height(end - start) - 2),
                left: 'calc(' + lane / lanes * 100 + '% + 2px)', width: 'calc(' + 100 / lanes + '% - 4px)' }}>
              <button className="time-event-body" aria-label={title + ' · ' + details} title={title + ' · ' + details}
                onClick={() => selectEntry(entry)} draggable={canMove}
                onDragStart={canMove ? event => begin(event, entry, 'move') : undefined} onDragEnd={clear}>
                <strong>{title}</strong>{height(end - start) >= 38 && <small>{entry.label} · {clockLabel(start)}{entry.result && ' · ' + entry.result}</small>}
              </button>
              {canResize && end - start >= 45 && <button type="button" className="resize-event"
                aria-label={'Change end time for ' + entry.title} title="Drag to change end time, or select to edit"
                draggable onDragStart={event => begin(event, entry, 'resize')} onDragEnd={clear}
                onClick={() => addEvent({ date, commitmentId: entry.id })}/>}
            </div>;
          })}
          {date === now.date && now.minutes >= firstMinute && now.minutes < lastMinute && <div className="now-line" role="img" aria-label={'Current time ' + clockLabel(now.minutes)} style={{ top: top(now.minutes) }}/>}
          {preview?.date === date && <div className="time-drop-preview" style={{ top: top(preview.start), height: height(preview.end - preview.start) }}>
            {clockLabel(preview.start)}–{clockLabel(preview.end)}
          </div>}
        </div>)}
      </div>
    </div>
  </div>;
}
