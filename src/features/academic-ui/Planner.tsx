import { importedCourseCode } from '../../../shared/courseIdentity';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import type { EventCategory, StudentContext, StudySession } from '../../../shared/types';
import { calendarEntries, calendarTypes, type CalendarEntry, type CalendarType } from './calendarLayout';
import { HourlyCalendar } from './HourlyCalendar';
import { ProvisionalChangeMenu, type ChangeSelection } from './ProvisionalChangeMenu';
import { clockLabel, dateRange, dayDate, longDate, shortDate } from './workspaceDates';
import { provisionalStudy } from '../../../shared/studyWorkload';
import { CalendarDraft, type CalendarSlot } from './CalendarDraft';
import { resolveClock } from '../../../shared/clock';

export type EventStart = { date?: string; minute?: number; category?: EventCategory; repeat?: boolean; commitmentId?: string; endMinute?: number; title?: string };
export type StudyBlockStart = { date?: string; minute?: number; endMinute?: number; courseId?: string; assessmentId?: string; title?: string; minutes?: number };
export type CalendarDay = { date: string; entries: CalendarEntry[] };
type View = 'Day' | 'Week' | 'Month' | 'Agenda';
const views: View[] = ['Day', 'Week', 'Month', 'Agenda'];
const defaultTypes = Object.keys(calendarTypes).filter(type => type !== 'opportunity') as CalendarType[];
const monthLabel = new Intl.DateTimeFormat('en-CA', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const compactDay = new Intl.DateTimeFormat('en-CA', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function shiftMonth(date: string, direction: number) {
  const month = dayDate(date);
  month.setUTCMonth(month.getUTCMonth() + direction, 1);
  return month.toISOString().slice(0, 10);
}

export function entryTitle(entry: CalendarEntry, code?: string) {
  if (code && entry.title.toUpperCase().startsWith(code.toUpperCase() + ' ')) return entry.title;
  return [code, entry.title].filter(Boolean).join(' · ');
}
export function entryTime(entry: CalendarEntry) {
  if (entry.block) {
    const start = clockLabel(entry.block.start), end = clockLabel(entry.block.end);
    return start + '–' + end;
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
    (entry.preview ? ' study-preview' : '') +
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
  const editable = !!s && entry.date >= s.today;
  const isProvisional = entry.type === 'study' && !!entry.provisional && !entry.result && editable && !!confirmStudy && !!changeStudy && !!dismissStudy;
  const isJustConfirmed = entry.type === 'study' && justConfirmedId === entry.id;
  const title = entryTitle(entry, code);
  const durationMinutes = entry.block ? entry.block.end - entry.block.start : entry.duration ?? 60;

  if (!isProvisional) {
    return (
      <button type="button" className={'agenda-entry ' + entryClass(entry) + (isJustConfirmed ? ' just-confirmed' : '')} style={entryStyle(entry)} onClick={open}>
        <span className="agenda-time">{entryTime(entry)}</span>
        <span className="agenda-description">
          <strong>{title}</strong>
          <small>{entry.label}{entry.result && ' · ' + (entry.result === 'completed' ? 'Reported' : 'Missed')}</small>
          {focus && <small className="entry-focus">Focus: {focus}</small>}
        </span>
        <span className="disclosure-chevron row-chevron" aria-hidden="true"/>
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
  confirmStudy, changeStudy, dismissStudy, justConfirmedId, startOnboarding, previews, saveDraft, reviewStudyPlan, reviewStudyDayOff, editStudyHours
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
  startOnboarding?: () => void;
  previews: StudySession[];
  saveDraft: import('./CalendarDraft').SaveCalendarDraft;
  reviewStudyPlan: () => void;
  reviewStudyDayOff: () => void;
  editStudyHours: () => void;
}) {
  const [view, setView] = useState<View>(() => matchMedia('(max-width: 680px)').matches ? 'Agenda' : 'Week');
  const [types, setTypes] = useState(() => new Set(defaultTypes));
  const [availability, setAvailability] = useState(false);
  const [scrollTrigger, setScrollTrigger] = useState(0);
  const [draft, setDraft] = useState<CalendarSlot | null>(null);
  const [dismissedInvite, setDismissedInvite] = useState(false);
  const plannerRoot = useRef<HTMLElement>(null);
  useEffect(() => setDraft(null), [date, view, s.semester.id]);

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
    return { date: day, entries: calendarEntries(s, day, types, previews) };
  }), [s, first, count, types, previews]);
  const courses = useMemo(() => new Map(s.courses.map(course => [course.id, importedCourseCode(course.code, course.name) ?? course.code])), [s.courses]);
  const code = (entry: CalendarEntry) => courses.get(entry.courseId || '');
  const openDay = (day: string) => { setDate(day); setView('Day'); };
  function step(direction: number) {
    setDate(view === 'Month' ? shiftMonth(date, direction) : calendarDay(date, direction * count));
  }
  const activeMonth = monthLabel.format(dayDate(date));
  const activeRange = view === 'Month' ? activeMonth : dateRange(first, calendarDay(first, count - 1));
  const outsideSemester = s.today < s.semester.start || s.today > s.semester.end;
  const canAdd = date >= s.today;
  const newDraft = () => {
    if (canAdd) setDraft({ date, start: 14 * 60, end: 15 * 60 });
    else addEvent({ date });
  };
  const provisional = days.some(day => provisionalStudy(s.profile, day.date) && day.entries.some(e => e.type === 'study' && !e.result && e.date >= s.today));

  return <section ref={plannerRoot} className="calendar planner" aria-label="Calendar">
    <div className="planner-heading">
      <h1 className="sr-only" tabIndex={-1}>Calendar</h1>
      <div className="planner-period">
        <div className="planner-navigation">
          <div className="calendar-step" role="group" aria-label="Navigate dates">
            <button type="button" className="secondary calendar-arrow"
              aria-label={'Previous ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(-1)}>‹</button>
            <button type="button" className="secondary calendar-arrow"
              aria-label={'Next ' + (view === 'Agenda' ? 'week' : view.toLowerCase())} onClick={() => step(1)}>›</button>
            <button type="button" className="secondary calendar-today" onClick={() => { setDate(s.today); setScrollTrigger(n => n + 1); }}
              title={longDate(s.today)}>Today</button>
          </div>
          <div className="calendar-period-copy" aria-live="polite" aria-atomic="true">
            <h2><span key={activeMonth}>{activeMonth}</span></h2>
            {view !== 'Month' && <p className="calendar-range">{activeRange}</p>}
          </div>
        </div>
        {outsideSemester && (
          <button type="button" className="text-button calendar-term-jump"
            onClick={() => setDate(s.today > s.semester.end ? s.semester.end : s.semester.start)}
            title={`Jump to ${s.semester.label} dates`}>
            Jump to semester
          </button>
        )}
      </div>
      <div className="planner-toolbar">
        <div className="planner-options">
          <div className="view-switch" role="group" aria-label="Calendar view">
            {views.map(item => <button key={item} aria-pressed={item === view} onClick={() => setView(item)}>
              <span className={'calendar-view-icon calendar-view-' + item.toLowerCase()} aria-hidden="true"/>{item}
            </button>)}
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
      <div className="planner-actions">
        <button className="secondary" onClick={() => addStudyBlock({ date })}>Add study block</button>
        <button className="planner-primary" onClick={newDraft}><span aria-hidden="true">+</span> Add event</button>
      </div>
    </div>

    {!s.courses.length && startOnboarding && !dismissedInvite && <div className="schedule-notice study-invite">
      <div>
        <strong>Using Motion as a calendar</strong>
        <p>Add work shifts, events, and study blocks anytime — or upload syllabi whenever you’re ready to bring in classes and deadlines.</p>
      </div>
      <div className="form-actions">
        <button onClick={startOnboarding}>Upload syllabi</button>
        <button type="button" className="text-button" onClick={() => setDismissedInvite(true)}>Dismiss</button>
      </div>
    </div>}

    {provisional && <p className="quiet">Study on days beyond your confirmed work roster is tentative.</p>}

    <div className="planner-layout">
      <div className="planner-main">
        {draft && <CalendarDraft key={draft.date + ':' + draft.start + ':' + draft.end} slot={draft} s={s} save={saveDraft}
          close={() => setDraft(null)} more={values => {
            addEvent({ date: draft.date, minute: values.start, endMinute: values.end, title: values.title });
            setDraft(null);
          }}/>}
        {view === 'Day' || view === 'Week' ? <HourlyCalendar s={s} days={days} selectedDate={date} availability={availability} visibility={[...types].sort().join(',')}
          addEvent={addEvent} addStudyBlock={addStudyBlock} draft={draft} setDraft={setDraft} selectEntry={selectEntry} moveStudy={moveStudy} resizeStudy={resizeStudy}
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
              <button className="text-button" onClick={newDraft}>Add an event</button>
            </div>}
          </div>}
      </div>
      <CalendarSidebar s={s} date={date} setDate={setDate} types={types} previews={previews} code={code}
        selectEntry={selectEntry} showAgenda={day => { setDate(day); setView('Agenda'); }}
        reviewStudyPlan={reviewStudyPlan} reviewStudyDayOff={reviewStudyDayOff} editStudyHours={editStudyHours}/>
    </div>
  </section>;
}

function CalendarSidebar({
  s, date, setDate, types, previews, code, selectEntry, showAgenda, reviewStudyPlan, reviewStudyDayOff, editStudyHours
}: {
  s: StudentContext;
  date: string;
  setDate: (date: string) => void;
  types: ReadonlySet<CalendarType>;
  previews: StudySession[];
  code: (entry: CalendarEntry) => string | undefined;
  selectEntry: (entry: CalendarEntry) => void;
  showAgenda: (date: string) => void;
  reviewStudyPlan: () => void;
  reviewStudyDayOff: () => void;
  editStudyHours: () => void;
}) {
  const selectedMonth = date.slice(0, 7) + '-01';
  const [browse, setBrowse] = useState<{ source: string; month: string }>();
  const month = browse?.source === selectedMonth ? browse.month : selectedMonth;
  const monthFirst = calendarDay(month, 1 - calendarWeekday(month));
  const visibleDates = useMemo(() => Array.from({ length: 42 }, (_, i) => {
    const day = calendarDay(monthFirst, i);
    const marks = day.slice(0, 7) === month.slice(0, 7)
      ? [...new Set(calendarEntries(s, day, types, previews).filter(item => !item.result).map(item => item.type))].slice(0, 3) : [];
    return { day, marks };
  }), [month, monthFirst, s, types, previews]);
  const upcoming = useMemo(() => {
    const now = resolveClock(s.profile.timezone, s.clock);
    const result: CalendarEntry[] = [];
    for (let offset = 0; offset < 14 && result.length < 3; offset++) {
      const day = calendarDay(date, offset);
      const entries = calendarEntries(s, day, types, previews).filter(entry => !entry.result && !entry.provisional &&
        (entry.type !== 'study' || !!entry.block) && (day !== now.date || !entry.block || entry.block.end > now.minutes));
      result.push(...entries.slice(0, 3 - result.length));
    }
    return result;
  }, [date, s, types, previews]);
  const weekStart = calendarDay(date, 1 - calendarWeekday(date));
  const weekEnd = calendarDay(weekStart, 6);
  const studyMinutes = s.sessions.filter(session => session.mode === 'timed' && session.status === 'planned' &&
    session.date >= weekStart && session.date <= weekEnd).reduce((total, session) => total + session.durationMinutes, 0);
  const studyDuration = [Math.floor(studyMinutes / 60) ? Math.floor(studyMinutes / 60) + ' hr' : '',
    studyMinutes % 60 ? studyMinutes % 60 + ' min' : ''].filter(Boolean).join(' ');

  return <aside className="planner-sidebar" aria-label="Calendar tools">
    <section className="planner-panel planner-mini" aria-label="Date navigator">
      <div className="planner-panel-heading">
        <h3 aria-live="polite">{monthLabel.format(dayDate(month))}</h3>
        <div className="mini-month-actions">
          <button type="button" className="text-button calendar-arrow" aria-label="Previous month in date navigator"
            onClick={() => setBrowse({ source: selectedMonth, month: shiftMonth(month, -1) })}>‹</button>
          <button type="button" className="text-button calendar-arrow" aria-label="Next month in date navigator"
            onClick={() => setBrowse({ source: selectedMonth, month: shiftMonth(month, 1) })}>›</button>
        </div>
      </div>
      <div className="mini-month-grid">
        {weekdays.map(day => <span aria-hidden="true" className="mini-weekday" key={day}>{day}</span>)}
        {visibleDates.map(({ day, marks }) => <button key={day} type="button" className={'mini-day' + (day.slice(0, 7) !== month.slice(0, 7) ? ' is-outside' : '')}
          aria-label={longDate(day)} aria-current={day === s.today ? 'date' : undefined} aria-pressed={day === date}
          onClick={() => { setBrowse(undefined); setDate(day); }}>
          {Number(day.slice(-2))}
          <span className="mini-day-marks" aria-hidden="true">{marks.map(type => <i className={'entry-' + type} key={type}/>)}</span>
        </button>)}
      </div>
      <WorkspaceDateField type="date" aria-label="Jump to date" value={date}
        onChange={event => {
          const value = event.currentTarget.value;
          if (/^\d{4}-\d\d-\d\d$/.test(value)) { setBrowse(undefined); setDate(value); }
        }}/>
    </section>

    <section className="planner-panel planner-upcoming" aria-labelledby="planner-upcoming-title">
      <div className="planner-panel-heading">
        <h3 id="planner-upcoming-title">Coming up</h3>
        <button type="button" className="text-button" onClick={() => showAgenda(date)}>Agenda <span aria-hidden="true">›</span></button>
      </div>
      {upcoming.length ? <div className="upcoming-entries">
        {upcoming.map(entry => <button key={entry.date + ':' + entry.id} type="button" style={entryStyle(entry)}
          className={'sidebar-event ' + entryClass(entry)} onClick={() => selectEntry(entry)}>
          <span className="sidebar-event-mark" aria-hidden="true"/>
          <span className="sidebar-event-label">
            <strong>{entryTitle(entry, code(entry))}</strong>
            <small>{entry.date === s.today ? 'Today' : compactDay.format(dayDate(entry.date))} · {entryTime(entry)}</small>
          </span>
        </button>)}
      </div> : <p className="quiet">No visible events in the next two weeks.</p>}
    </section>

    <section className="planner-panel planner-study">
      <h3>Study plan</h3>
      {studyMinutes > 0 && <p><strong>{studyDuration}</strong> on the calendar this week</p>}
      <div className="planner-study-actions">
        <button type="button" className="secondary" onClick={reviewStudyPlan}>Preview plan</button>
        <button type="button" className="text-button" onClick={reviewStudyDayOff}>Take a day off</button>
        <button type="button" className="text-button" onClick={editStudyHours}>Study hours</button>
      </div>
    </section>
  </aside>;
}
