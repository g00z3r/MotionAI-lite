import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import type { EventCategory, StudentContext } from '../../../shared/types';
import { calendarEntries, calendarTypes, type CalendarEntry, type CalendarType } from './calendarLayout';
import { HourlyCalendar } from './HourlyCalendar';
import { ProvisionalChangeMenu, type ChangeSelection } from './ProvisionalChangeMenu';
import { clockLabel, dayDate, longDate, monthDay, shortDate } from './workspaceDates';
import { provisionalStudy } from '../../../shared/studyWorkload';

export type EventStart = { date?: string; minute?: number; category?: EventCategory; repeat?: boolean; commitmentId?: string; endMinute?: number };
export type StudyBlockStart = { date?: string; minute?: number; endMinute?: number; courseId?: string; assessmentId?: string; title?: string; minutes?: number };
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
  return entry.courseColor ? { '--course-color': entry.courseColor } as CSSProperties : {};
}

export function entryClass(entry: CalendarEntry) {
  return (
    'entry-' +
    entry.type +
    (entry.studyKind ? ' study-' + entry.studyKind : '') +
    (entry.provisional ? ' is-provisional' : '') +
    (entry.confirmed ? ' is-confirmed' : '')
  );
}

export function EntryRow({
  entry,
  code,
  open,
  s,
  confirmStudy,
  changeStudy,
  dismissStudy,
  justConfirmedId,
  focus
}: {
  entry: CalendarEntry;
  code?: string;
  open: () => void;
  s?: StudentContext;
  confirmStudy?: (id: string) => void;
  changeStudy?: (id: string, selection: ChangeSelection) => void;
  dismissStudy?: (id: string) => void;
  justConfirmedId?: string | null;
  /** Contextual learning focus attached to this study block (Pass 14.3). */
  focus?: string;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const editable = !!s && entry.date >= s.today && entry.date >= s.semester.start && entry.date <= s.semester.end;
  const isProvisional = entry.type === 'study' && !!entry.provisional && !entry.result && editable && !!confirmStudy && !!changeStudy && !!dismissStudy;
  const isJustConfirmed = entry.type === 'study' && justConfirmedId === entry.id;
  const title = entryTitle(entry, code);
  const durationMinutes = entry.block ? entry.block.end - entry.block.start : entry.duration ?? 60;

  if (!isProvisional) {
    return (
      <button className={'agenda-entry ' + entryClass(entry) + (isJustConfirmed ? ' just-confirmed' : '')} style={entryStyle(entry)} onClick={open}>
        <span className="agenda-time">{entryTime(entry)}</span>
        <span className="agenda-description">
          <strong>{title}</strong>
          <small>{entry.label}{entry.result && ' · ' + (entry.result === 'completed' ? 'Reported' : 'Missed')}</small>
          {focus && <small className="entry-focus">Focus: {focus}</small>}
        </span>
        <span aria-hidden="true">›</span>
      </button>
    );
  }

  return (
    <div className={'agenda-entry agenda-provisional ' + entryClass(entry) + (menuOpen ? ' is-menu-open' : '')} style={entryStyle(entry)} data-provisional="true">
      <button type="button" className="agenda-provisional-main" onClick={open}>
        <span className="agenda-time">{entryTime(entry)}</span>
        <span className="agenda-description">
          <strong>{title}</strong>
          <small>Suggested</small>
          {focus && <small className="entry-focus">Focus: {focus}</small>}
        </span>
      </button>
      <div className="agenda-provisional-actions">
        <button
          type="button"
          className="provisional-change"
          aria-label={'Change ' + title}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={e => {
            e.stopPropagation();
            setMenuOpen(!menuOpen);
          }}
        >
          Change
        </button>
        <button
          type="button"
          className="provisional-confirm"
          aria-label={'Confirm ' + title}
          title="Confirm study session"
          onClick={e => {
            e.stopPropagation();
            setMenuOpen(false);
            confirmStudy(entry.id);
          }}
        >
          ✓
        </button>
      </div>
      {menuOpen && s && (
        <ProvisionalChangeMenu
          s={s}
          sessionId={entry.id}
          date={entry.date}
          durationMinutes={durationMinutes}
          isGeneral={entry.studyKind === 'general'}
          onSelect={selection => {
            setMenuOpen(false);
            changeStudy(entry.id, selection);
          }}
          onDismiss={() => {
            setMenuOpen(false);
            dismissStudy(entry.id);
          }}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </div>
  );
}

export function Planner({
  s, date, setDate, addEvent, addStudyBlock, selectEntry, moveStudy, resizeStudy,
  confirmStudy, changeStudy, dismissStudy, justConfirmedId, sessionControls,
  explorePlanning, inviteDismissed, dismissInvite, startOnboarding
}: {
  s: StudentContext;
  date: string;
  setDate: (date: string) => void;
  addEvent: (start: EventStart) => void;
  addStudyBlock: (start: StudyBlockStart) => void;
  selectEntry: (entry: CalendarEntry) => void;
  moveStudy: (id: string, date: string, startMinute: number, endMinute: number) => void;
  resizeStudy: (id: string, date: string, startMinute: number, endMinute: number) => void;
  confirmStudy: (id: string) => void;
  changeStudy: (id: string, selection: ChangeSelection) => void;
  dismissStudy: (id: string) => void;
  justConfirmedId?: string | null;
  sessionControls?: ReactNode;
  explorePlanning?: () => void;
  inviteDismissed?: boolean;
  dismissInvite?: () => void;
  startOnboarding?: () => void;
}) {
  const [view, setView] = useState<View>(() => matchMedia('(max-width: 680px)').matches ? 'Agenda' : 'Week');
  const [types, setTypes] = useState(() => new Set(defaultTypes));
  const [availability, setAvailability] = useState(false);
  const [scrollTrigger, setScrollTrigger] = useState(0);
  const plannerRoot = useRef<HTMLElement>(null);

  // Close open calendar popovers on Escape or outside click and restore focus cleanly.
  useEffect(() => {
    const closeMenus = (event: MouseEvent | KeyboardEvent) => {
      const root = plannerRoot.current;
      if (!root) return;
      const openMenus = Array.from(root.querySelectorAll<HTMLDetailsElement>('details.planner-menu[open]'));
      if (!openMenus.length) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        for (const menu of openMenus) {
          menu.open = false;
          menu.querySelector<HTMLElement>('summary')?.focus();
        }
        return;
      }
      const target = event.target as Node | null;
      for (const menu of openMenus) {
        if (target && !menu.contains(target)) menu.open = false;
      }
    };
    document.addEventListener('mousedown', closeMenus);
    document.addEventListener('keydown', closeMenus);
    return () => {
      document.removeEventListener('mousedown', closeMenus);
      document.removeEventListener('keydown', closeMenus);
    };
  }, []);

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
  const outsideSemester = s.today < s.semester.start || s.today > s.semester.end;
  const canAdd = date >= s.today && date >= s.semester.start && date <= s.semester.end;
  const provisional = days.some(day => provisionalStudy(s.profile, day.date) && day.entries.some(e => e.type === 'study' && !e.result && e.date >= s.today));
  const pendingProposal = s.proposals.at(-1)?.status === 'pending';
  const showStudyInvite = s.courses.length > 0 && !s.sessions.length && !pendingProposal && !inviteDismissed && !!explorePlanning;

  return <section ref={plannerRoot} className="calendar planner" aria-label="Calendar">
    <div className="planner-heading">
      <div><h1 tabIndex={-1}>Calendar</h1><p className="calendar-range" aria-live="polite">{activeRange}</p></div>
      <div className="planner-actions">
        {sessionControls}
        <details className="planner-menu">
          <summary className="primary-summary">Add to calendar <span aria-hidden="true">▾</span></summary>
          <div className="planner-popover">
            <button className="text-button" onClick={event => {
              event.currentTarget.closest('details')!.open = false;
              addStudyBlock({ date });
            }}>Add study block</button>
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

    {!s.courses.length && startOnboarding && <div className="schedule-notice study-invite">
      <div>
        <strong>Your {s.semester.label} calendar is empty</strong>
        <p>Upload your syllabi to add classes and deadlines automatically.</p>
      </div>
      <button onClick={startOnboarding}>Upload syllabi</button>
    </div>}

    {showStudyInvite && <div className="schedule-notice study-invite">
      <div>
        <strong>Your confirmed classes and deadlines are ready</strong>
        <p>Want Motion to suggest tentative study times in your open hours? Preview recommendations anytime — nothing changes without your approval.</p>
      </div>
      <div className="form-actions">
        <button onClick={explorePlanning}>Preview study recommendations</button>
        {dismissInvite && <button className="text-button" onClick={dismissInvite}>Keep calendar only</button>}
      </div>
    </div>}

    {provisional && <p className="quiet">Study on days beyond your confirmed work roster is tentative.</p>}

    <div className="planner-toolbar">
      <div className="planner-navigation">
        <button className="secondary calendar-arrow" title={'Previous ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} aria-label={'Previous ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(-1)}>←</button>
        <button className="secondary" onClick={() => { setDate(s.today); setScrollTrigger(n => n + 1); }}
          title={longDate(s.today)}>Today</button>
        {outsideSemester && (
          <button className="text-button" onClick={() => setDate(s.today > s.semester.end ? s.semester.end : s.semester.start)}
            title={`Jump to ${s.semester.label} dates`}>
            {s.semester.label}
          </button>
        )}
        <button className="secondary calendar-arrow" title={'Next ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} aria-label={'Next ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(1)}>→</button>
        <input type="date" aria-label="Jump to date" value={date} onChange={event => event.currentTarget.value && /^\d{4}-\d\d-\d\d$/.test(event.currentTarget.value) && setDate(event.currentTarget.value)}/>
      </div>
      <div className="planner-options">
        <div className="view-switch" role="group" aria-label="Calendar view">
          {views.map(item => <button key={item} aria-pressed={item === view} onClick={() => setView(item)}>{item}</button>)}
        </div>
        <details className="planner-menu filter-menu">
          <summary>Display <span aria-hidden="true">▾</span></summary>
          <div className="planner-popover">
            {(Object.entries(calendarTypes) as [CalendarType, string][]).map(([type, label]) => <label key={type}>
              <input type="checkbox" checked={types.has(type)} onChange={event => {
                const next = new Set(types);
                if (event.target.checked) next.add(type); else next.delete(type);
                setTypes(next);
              }}/>{label}
            </label>)}
            <hr/>
            <label><input type="checkbox" checked={availability} onChange={event => setAvailability(event.target.checked)}/>Study hours overlay</label>
          </div>
        </details>
      </div>
    </div>

    {view === 'Day' || view === 'Week' ? <HourlyCalendar s={s} days={days} availability={availability} visibility={[...types].sort().join(',')}
      addEvent={addEvent} addStudyBlock={addStudyBlock} selectEntry={selectEntry} moveStudy={moveStudy} resizeStudy={resizeStudy}
      confirmStudy={confirmStudy} changeStudy={changeStudy} dismissStudy={dismissStudy} justConfirmedId={justConfirmedId}
      openDay={view === 'Week' ? openDay : undefined} scrollTrigger={scrollTrigger}/>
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
          {day.entries.map(entry => <EntryRow key={entry.type + entry.id} entry={entry} code={code(entry)} open={() => selectEntry(entry)}
            s={s} confirmStudy={confirmStudy} changeStudy={changeStudy} dismissStudy={dismissStudy} justConfirmedId={justConfirmedId}/>)}
        </section>)}
        {canAdd && <div className="form-actions">
          <button className="secondary" onClick={() => addStudyBlock({ date })}>+ Study block</button>
          <button className="text-button" onClick={() => addEvent({ date })}>Add an event</button>
        </div>}
      </div>}
  </section>;
}
