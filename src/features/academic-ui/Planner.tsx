import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import { localParts } from '../../../shared/calendarTime';
import type { EventCategory, StudentContext } from '../../../shared/types';
import { calendarEntries, calendarTypes, type CalendarEntry, type CalendarType } from './calendarLayout';
import { HourlyCalendar } from './HourlyCalendar';
import { clockLabel, dayDate, longDate, monthDay, shortDate } from './workspaceDates';
import { provisionalStudy } from '../../../shared/studyWorkload';

export type EventStart = { date?: string; minute?: number; category?: EventCategory; repeat?: boolean; commitmentId?: string; endMinute?: number };
export type CalendarDay = { date: string; entries: CalendarEntry[] };
type View = 'Day' | 'Week' | 'Month' | 'Agenda';
const views: View[] = ['Day', 'Week', 'Month', 'Agenda'];
const defaultTypes = Object.keys(calendarTypes).filter(type => type !== 'opportunity') as CalendarType[];
const monthLabel = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function entryTitle(entry: CalendarEntry, code?: string) {
  return [code, entry.title].filter(Boolean).join(' · ');
}
export function entryTime(entry: CalendarEntry) {
  if (entry.block) {
    const start = clockLabel(entry.block.start), end = clockLabel(entry.block.end);
    return (start.slice(-2) === end.slice(-2) ? start.slice(0, -3) : start) + '–' + end;
  }
  if (entry.duration) return entry.duration + ' min, flexible';
  return entry.allDay ? 'All day' : 'Due that day';
}
export function entryStyle(entry: CalendarEntry): CSSProperties {
  return entry.courseColor ? {'--course-color':entry.courseColor} as CSSProperties : {};
}

export function entryClass(entry: CalendarEntry) {
  return 'entry-' + entry.type + (entry.studyKind ? ' study-' + entry.studyKind : '');
}

export function EntryRow({ entry, code, open }: { entry: CalendarEntry; code?: string; open: () => void }) {
  return <button className={'agenda-entry ' + entryClass(entry)} style={entryStyle(entry)} onClick={open}>
    <span className="agenda-time">{entryTime(entry)}</span>
    <span className="agenda-description">
      <strong>{entryTitle(entry, code)}</strong>
      <small>{entry.label}{entry.result && ' · ' + (entry.result === 'completed' ? 'Reported' : 'Missed')}</small>
    </span>
    <span aria-hidden="true">›</span>
  </button>;
}

export function Planner({ s, date, setDate, addEvent, selectEntry, moveStudy, sessionControls }: {
  s: StudentContext; date: string; setDate: (date: string) => void; addEvent: (start: EventStart) => void;
  selectEntry: (entry: CalendarEntry) => void; moveStudy: (id: string, date: string, minute: number) => void;
  sessionControls?: ReactNode;
}) {
  const [view, setView] = useState<View>(() => matchMedia('(max-width: 680px)').matches ? 'Agenda' : 'Week');
  const [types, setTypes] = useState(() => new Set(defaultTypes));
  const [availability, setAvailability] = useState(false);
  const [timeline, setTimeline] = useState<'focus' | 'full'>('focus');
  const monday = calendarDay(date, 1 - calendarWeekday(date));
  const monthStart = date.slice(0, 7) + '-01';
  const monthGrid = calendarDay(monthStart, 1 - calendarWeekday(monthStart));
  const first = view === 'Month' ? monthGrid : view === 'Week' ? monday : date;
  const count = view === 'Month' ? 42 : view === 'Day' ? 1 : 7;
  const days = useMemo(() => Array.from({ length: count }, (_, index) => {
    const day = calendarDay(first, index);
    return { date: day, entries: calendarEntries(s, day, types) };
  }), [s, first, count, types]);
  const courses = useMemo(() => new Map(s.courses.map(course => [course.id, course.code])), [s.courses]);
  const code = (entry: CalendarEntry) => courses.get(entry.courseId || '');
  const openDay = (day: string) => { setDate(day); setView('Day'); };
  function step(direction: number) {
    if (view === 'Month') {
      const month = dayDate(date);
      month.setUTCMonth(month.getUTCMonth() + direction, 1);
      setDate(month.toISOString().slice(0, 10));
    } else {
      setDate(calendarDay(date, direction * count));
    }
  }
  const activeRange = view === 'Day' ? longDate(date) : view === 'Month'
    ? monthLabel.format(dayDate(date)) : monthDay(first) + ' – ' + monthDay(calendarDay(first, count - 1));
  const livePlanningDate = s.today === localParts(Date.now(),s.profile.timezone).date;
  const canAdd = date >= s.today && date >= s.semester.start && date <= s.semester.end;
  const provisional = days.some(day=>provisionalStudy(s.profile,day.date)&&day.entries.some(e=>e.type==='study'&&!e.result&&e.date>=s.today));
  return <section className="calendar planner" aria-label="Calendar">
    <div className="planner-heading">
      <div><h1 tabIndex={-1}>Calendar</h1><p className="calendar-range" aria-live="polite">{activeRange}</p></div>
      <div className="planner-actions">
        {sessionControls}
        <details className="planner-menu">
          <summary className="primary-summary">Add to calendar <span aria-hidden="true">▾</span></summary>
          <div className="planner-popover">
            {([
              ['New event', { date }],
              ['Add work shift', { date, category: 'work' }],
              ['Book time off', { date, category: 'timeOff' }]
            ] as [string, EventStart][]).map(([label, start]) => <button className="text-button" key={label} onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              addEvent(start);
            }}>{label}</button>)}
          </div>
        </details>
      </div>
    </div>
    {provisional&&<p className="quiet">Study on days with unconfirmed shifts is tentative.</p>}
    <div className="planner-toolbar">
      <div className="planner-navigation">
        <button className="secondary calendar-arrow" aria-label={'Previous ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(-1)}>←</button>
        <button className="secondary" onClick={() => setDate(s.today)}
         title={livePlanningDate ? undefined : longDate(s.today)}>{livePlanningDate ? 'Today' : 'Planning date'}</button>
        <button className="secondary calendar-arrow" aria-label={'Next ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(1)}>→</button>
        <input type="date" aria-label="Go to date" value={date} onChange={event => event.currentTarget.value && /^\d{4}-\d\d-\d\d$/.test(event.currentTarget.value) && setDate(event.currentTarget.value)}/>
      </div>
      <div className="planner-options">
        {(view === 'Day' || view === 'Week') && <button className="secondary timeline-toggle" aria-pressed={timeline === 'full'}
          onClick={() => setTimeline(timeline === 'focus' ? 'full' : 'focus')}>24-hour timeline</button>}
        <div className="view-switch" role="group" aria-label="Calendar view">
          {views.map(item => <button key={item} aria-pressed={item === view} onClick={() => setView(item)}>{item}</button>)}
        </div>
        <details className="planner-menu filter-menu">
          <summary>Show <span aria-hidden="true">▾</span></summary>
          <div className="planner-popover">
            {(Object.entries(calendarTypes) as [CalendarType, string][]).map(([type, label]) => <label key={type}>
              <input type="checkbox" checked={types.has(type)} onChange={event => {
                const next = new Set(types);
                if (event.target.checked) next.add(type); else next.delete(type);
                setTypes(next);
              }}/>{label}
            </label>)}
            <label><input type="checkbox" checked={availability} onChange={event => setAvailability(event.target.checked)}/>Study availability</label>
          </div>
        </details>
      </div>
    </div>
    {view === 'Day' || view === 'Week' ? <HourlyCalendar s={s} days={days} availability={availability} timeline={timeline} visibility={[...types].sort().join(',')}
      addEvent={addEvent} selectEntry={selectEntry} moveStudy={moveStudy} openDay={view === 'Week' ? openDay : undefined}/>
      : view === 'Month' ? <div className="month-scroll" tabIndex={0} role="region" aria-label="Month grid">
        <div className="month-grid">
          {weekdays.map(day => <div className="month-weekday" key={day}>{day}</div>)}
          {days.map(({ date: day, entries }) => <section key={day} className={'month-cell ' + (day.slice(0, 7) !== date.slice(0, 7) ? 'outside-month' : '')}>
            <button className="month-date" aria-current={day === s.today ? 'date' : undefined} aria-label={'Open ' + longDate(day)} onClick={() => openDay(day)}>{Number(day.slice(-2))}</button>
            {entries.slice(0, 3).map(entry => <button className={'month-event ' + entryClass(entry)} style={entryStyle(entry)} key={entry.type + entry.id}
              aria-label={entry.label + ' · ' + entryTitle(entry, code(entry))} onClick={() => selectEntry(entry)}>{entry.label} · {entryTitle(entry, code(entry))}</button>)}
            {entries.length > 3 && <button className="text-button" onClick={() => openDay(day)}>+{entries.length - 3} more</button>}
          </section>)}
        </div>
      </div> : <div className="calendar-agenda">
        {days.every(day => !day.entries.length) && <p className="empty-line">Nothing to show for these dates.</p>}
        {days.filter(day => day.entries.length).map(day => <section key={day.date}>
          <h2>{shortDate(day.date)}</h2>
          {day.entries.map(entry => <EntryRow key={entry.type + entry.id} entry={entry} code={code(entry)} open={() => selectEntry(entry)}/>)}
        </section>)}
        {canAdd && <button className="text-button" onClick={() => addEvent({ date })}>Add an event</button>}
      </div>}
  </section>;
}
