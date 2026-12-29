import { displayCourseCode } from '../../../shared/courseIdentity';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from 'react';
import { calendarWeekday } from '../../../shared/academicCalendar';
import { instant, localParts } from '../../../shared/calendarTime';
import { resolveClock } from '../../../shared/clock';
import { studyCapacity } from '../../../shared/studyCapacity';
import type { StudentContext } from '../../../shared/types';
import { EntryRow, entryClass, entryStyle, entryTime, entryTitle, type CalendarDay, type EventStart } from './Planner';
import { ProvisionalChangeMenu, type ChangeSelection } from './ProvisionalChangeMenu';
import type { CalendarEntry } from './calendarLayout';
import { useAdaptiveMotion } from './useAdaptiveMotion';
import { clockLabel, clockMinute, dayDate, longDate, shortDate } from './workspaceDates';
import type { CalendarSlot } from './CalendarDraft';

type Drag = { entry: CalendarEntry; mode: 'move' | 'resize'; offset: number };
type Drop = { date: string; start: number; end: number };
type FocusedSlot = { date: string; start: number; end: number };
const weekdayHeader = new Intl.DateTimeFormat('en-CA', { weekday: 'short', timeZone: 'UTC' });

function useCurrentTime(s: StudentContext) {
  const zone = s.profile.timezone;
  const clock = s.clock;
  const [now, setNow] = useState(() => resolveClock(zone, clock));
  useEffect(() => {
    const update = () => setNow(resolveClock(zone, clock));
    update();
    if (clock?.mode === 'simulated') return;
    const timer = window.setInterval(update, 30_000);
    return () => clearInterval(timer);
  }, [zone, clock?.mode, clock?.simulatedNow]);
  return now;
}

export function HourlyCalendar({
  s,
  days,
  selectedDate,
  availability,
  visibility,
  addEvent,
  addStudyBlock,
  draft,
  setDraft,
  selectEntry,
  moveStudy,
  resizeStudy,
  confirmStudy,
  changeStudy,
  dismissStudy,
  justConfirmedId,
  openDay,
  scrollTrigger
}: {
  s: StudentContext;
  days: CalendarDay[];
  selectedDate: string;
  availability: boolean;
  visibility: string;
  addEvent: (start: EventStart) => void;
  addStudyBlock: (start: { date: string; minute: number; endMinute?: number }) => void;
  draft: CalendarSlot | null;
  setDraft: (slot: CalendarSlot | null) => void;
  selectEntry: (entry: CalendarEntry) => void;
  moveStudy: (id: string, date: string, startMinute: number, endMinute: number) => void;
  resizeStudy: (id: string, date: string, startMinute: number, endMinute: number) => void;
  confirmStudy: (id: string) => void;
  changeStudy: (id: string, selection: ChangeSelection) => void;
  dismissStudy: (id: string) => void;
  justConfirmedId?: string | null;
  openDay?: (date: string) => void;
  scrollTrigger?: number;
}) {
  const zone = s.profile.timezone;
  const now = useCurrentTime(s);
  const scroll = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const gridBody = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const selectDrag = useRef<{ date: string; anchor: number; moved: boolean } | null>(null);
  const [preview, setPreview] = useState<Drop | null>(null);
  const [focusedSlot, setFocusedSlot] = useState<FocusedSlot | null>(null);
  const [dragSelection, setDragSelection] = useState<FocusedSlot | null>(null);
  const [hoverSlot, setHoverSlot] = useState<FocusedSlot | null>(null);
  const [untimedDate, setUntimedDate] = useState('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [colWidth, setColWidth] = useState<number>(() => (days.length > 1 ? 156 : 560));

  // Full 24-hour scrollable timeline with sensible initial positioning
  const firstMinute = 0;
  const lastMinute = 1440;
  const hourHeight = 68;
  const height = (minutes: number) => (minutes * hourHeight) / 60;
  const top = (minute: number) => height(minute - firstMinute);
  const tickMinutes = Array.from({ length: 24 }, (_, i) => i * 60);
  const first = days[0].date;
  const week = days.length > 1;

  useAdaptiveMotion(root, String(s.revision), first + ':' + days.length + ':' + visibility);

  const ranges = useMemo(
    () =>
      days.map(({ date }) => {
        if (!availability || date < s.semester.start || date > s.semester.end) return [];
        const manual = s.availability
          .filter(window => window.weekday === calendarWeekday(date))
          .map(window => ({
            start: clockMinute(window.startTime),
            end: clockMinute(window.endTime),
            derived: false
          }));
        const derived = s.profile.classGapStudy?.enabled ? studyCapacity(s, date).derived : [];
        return [
          ...manual,
          ...derived.map(slot => ({
            start: localParts(slot.start, zone).minutes,
            end: localParts(slot.end, zone).minutes,
            derived: true
          }))
        ];
      }),
    [availability, days, s, zone]
  );

  const courses = useMemo(() => new Map(s.courses.map(c => [c.id, displayCourseCode(c.code, c.name)])), [s.courses]);

  useLayoutEffect(() => {
    const pane = scroll.current;
    if (!pane) return;
    const current = resolveClock(zone, s.clock);
    const starts = days.flatMap(day => day.entries.flatMap(entry => entry.block ? [entry.block.start] : []));
    const focusMinute = selectedDate === current.date
      ? Math.max(0, current.minutes - 90)
      : starts.length ? Math.max(0, Math.min(...starts) - 45) : 7 * 60 + 30;
    pane.scrollTop = top(focusMinute);

    const column = gridBody.current?.querySelector<HTMLElement>(`[data-calendar-date="${selectedDate}"]`);
    if (!column || pane.scrollWidth <= pane.clientWidth) return;
    const columnBounds = column.getBoundingClientRect();
    const paneBounds = pane.getBoundingClientRect();
    const gutter = gridBody.current?.firstElementChild?.getBoundingClientRect().width ?? 0;
    if (columnBounds.left < paneBounds.left + gutter) pane.scrollLeft += columnBounds.left - paneBounds.left - gutter;
    else if (columnBounds.right > paneBounds.left + pane.clientWidth) pane.scrollLeft += columnBounds.right - paneBounds.left - pane.clientWidth;
  }, [first, week, selectedDate, scrollTrigger, zone, s.clock?.simulatedNow]);

  useEffect(() => {
    setFocusedSlot(null);
    setOpenMenuId(null);
    setHoverSlot(null);
  }, [first, week, selectedDate, scrollTrigger]);

  useEffect(() => {
    if (!draft) return;
    setFocusedSlot(null);
    setHoverSlot(null);
  }, [draft]);

  useEffect(() => {
    const el = gridBody.current;
    if (!el) return;
    const measure = () => {
      const col = el.querySelector<HTMLElement>('.time-column');
      if (col) {
        const w = col.getBoundingClientRect().width;
        if (w > 0) setColWidth(Math.round(w));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [days.length]);

  const editable = (date: string) => date >= s.today;
  const rawMinuteFromEvent = (event: MouseEvent<HTMLDivElement>) =>
    (event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60);
  const minuteFromEvent = (event: MouseEvent<HTMLDivElement>) => {
    const raw = rawMinuteFromEvent(event);
    return Math.max(0, Math.min(1425, Math.floor(raw / 15) * 15));
  };
  const centeredSlotStart = (event: MouseEvent<HTMLDivElement>) => {
    const raw = rawMinuteFromEvent(event);
    return Math.max(0, Math.min(1380, Math.round((raw - 30) / 15) * 15));
  };

  function begin(event: DragEvent<HTMLElement>, entry: CalendarEntry, mode: Drag['mode']) {
    event.stopPropagation();
    setHoverSlot(null);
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
    if (!active || !editable(date) || (active.mode === 'resize' && date !== active.entry.date)) return null;
    const block = active.entry.block!;
    const minute = (event.clientY - event.currentTarget.getBoundingClientRect().top) / (hourHeight / 60);
    if (active.mode === 'resize') {
      const maxEnd = active.entry.type === 'study' ? Math.min(1440, block.start + 360) : 1440;
      const end = Math.min(maxEnd, Math.max(block.start + 15, Math.round(minute / 15) * 15));
      return { date, start: block.start, end };
    }
    const duration = block.end - block.start;
    const start = Math.max(0, Math.min(1440 - duration, Math.round((minute - active.offset) / 15) * 15));
    return { date, start, end: start + duration };
  }

  const untimed = (entry: CalendarEntry) => !entry.block && entry.type !== 'study';
  const hasUntimed = days.some(day => day.entries.some(untimed));

  return (
    <div className="calendar-grid-wrapper">
      {focusedSlot && !draft && !dragSelection && !preview && (
        <div className="slot-action-bar" role="region" aria-label="Selected time slot">
          <span>
            <strong>{shortDate(focusedSlot.date)}</strong> · {clockLabel(focusedSlot.start)}–{clockLabel(focusedSlot.end)}
          </span>
          <div className="form-actions">
            <button
              type="button"
              className="secondary"
              onClick={() => {
                const slot = focusedSlot;
                setFocusedSlot(null);
                addStudyBlock({ date: slot.date, minute: slot.start, endMinute: slot.end });
              }}
            >
              + Study block
            </button>
            <button
              type="button"
              onClick={() => {
                const slot = focusedSlot;
                setFocusedSlot(null);
                setDraft(slot);
              }}
            >
              + Event
            </button>
            <button type="button" className="text-button" onClick={() => setFocusedSlot(null)}>
              Clear
            </button>
          </div>
        </div>
      )}

      <div
        className="calendar-grid-scroll"
        ref={scroll}
        tabIndex={0}
        role="region"
        aria-label={week ? 'Weekly 24-hour time grid' : 'Daily 24-hour time grid'}
      >
        <div
          className={'time-calendar ' + (week ? 'time-week' : 'time-day')}
          ref={root}
          style={{ '--calendar-hour': height(60) + 'px' } as React.CSSProperties}
        >
          <div className="time-calendar-head">
            <div className="time-grid header-grid">
              <span className="time-zone" title={zone}>
                {new Intl.DateTimeFormat('en-CA', { timeZone: zone, timeZoneName: 'short' })
                  .formatToParts(instant(first, 720, zone))
                  .find(part => part.type === 'timeZoneName')?.value}
              </span>
              {days.map(({ date }) => (
                <div key={date} className={'time-date' + (calendarWeekday(date) >= 6 ? ' is-weekend' : '')} data-selected={date === selectedDate}>
                  {openDay ? (
                    <button aria-label={longDate(date)} aria-current={date === s.today ? 'date' : undefined} onClick={() => openDay(date)}>
                      <span>{weekdayHeader.format(dayDate(date))}</span><strong>{Number(date.slice(-2))}</strong>
                    </button>
                  ) : (
                    <strong className="day-view-label">{shortDate(date)}</strong>
                  )}
                </div>
              ))}
            </div>
            {hasUntimed && (
              <div className="time-grid untimed-grid">
                <span className="time-zone">All day / due</span>
                {days.map(({ date, entries }) => {
                  const items = entries.filter(untimed);
                  return (
                    <div className="untimed-cell" key={date}>
                      {items.slice(0, 2).map(entry => (
                        <button
                          key={entry.type + entry.id}
                          className={'untimed-entry ' + entryClass(entry)}
                          style={entryStyle(entry)}
                          onClick={() => selectEntry(entry)}
                          aria-label={entry.label + ' · ' + entryTitle(entry, courses.get(entry.courseId || ''))}
                        >
                          {entry.label} · {entryTitle(entry, courses.get(entry.courseId || ''))}
                        </button>
                      ))}
                      {items.length > 2 && (
                        <button
                          className="text-button"
                          aria-expanded={untimedDate === date}
                          onClick={() => setUntimedDate(untimedDate === date ? '' : date)}
                        >
                          +{items.length - 2} more
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {hasUntimed &&
              days
                .find(day => day.date === untimedDate)
                ?.entries.filter(untimed)
                .slice(2)
                .map(entry => (
                  <EntryRow
                    key={entry.type + entry.id}
                    entry={entry}
                    code={courses.get(entry.courseId || '')}
                    open={() => selectEntry(entry)}
                  />
                ))}
          </div>
          <div className="time-grid time-grid-body" ref={gridBody}>
            <div className="tick-labels" aria-hidden="true">
              {tickMinutes.map(minute => (
                <span key={minute} style={{ top: top(minute) }}>
                  {clockLabel(minute).replace(':00', '')}
                </span>
              ))}
            </div>
            {days.map(({ date, entries }, index) => (
              <div
                key={date}
                className={'time-column' + (date === selectedDate ? ' selected-day' : '') + (calendarWeekday(date) >= 6 ? ' is-weekend' : '')}
                data-calendar-date={date}
                aria-label={longDate(date)}
                style={{ height: height(lastMinute - firstMinute) }}
                onMouseDown={event => {
                  if (event.button !== 0 || !editable(date) || (event.target as HTMLElement).closest('button')) return;
                  event.preventDefault();
                  setHoverSlot(null);
                  const anchor = minuteFromEvent(event);
                  selectDrag.current = { date, anchor, moved: false };
                }}
                onMouseMove={event => {
                  const sel = selectDrag.current;
                  if (!sel) {
                    if (draft || !editable(date) || drag.current || (event.target as HTMLElement).closest('.time-event, button')) {
                      setHoverSlot(null);
                      return;
                    }
                    const start = centeredSlotStart(event);
                    const end = Math.min(start + 60, 1440);
                    if (end - start < 30 || now.date === date && end <= now.minutes ||
                      entries.some(entry => entry.block && entry.block.start < end && entry.block.end > start)) {
                      setHoverSlot(null);
                      return;
                    }
                    setHoverSlot(previous => previous?.date === date && previous.start === start ? previous : { date, start, end });
                    return;
                  }
                  if (sel.date !== date) return;
                  const current = minuteFromEvent(event);
                  if (Math.abs(current - sel.anchor) >= 15) {
                    sel.moved = true;
                    const start = Math.min(sel.anchor, current);
                    const end = Math.min(1440, Math.max(sel.anchor, current) + 15);
                    setDragSelection({ date, start, end });
                  }
                }}
                onMouseUp={event => {
                  const sel = selectDrag.current;
                  selectDrag.current = null;
                  if (!sel || sel.date !== date) return;
                  if (sel.moved && dragSelection) {
                    const chosen = dragSelection;
                    setDragSelection(null);
                    setFocusedSlot(null);
                    setDraft(chosen);
                  } else {
                    setDragSelection(null);
                    if (draft || !editable(date) || (event.target as HTMLElement).closest('button')) return;
                    const start = centeredSlotStart(event);
                    setFocusedSlot({ date, start, end: Math.min(1440, start + 60) });
                  }
                }}
                onMouseLeave={() => {
                  setHoverSlot(null);
                  if (selectDrag.current?.date === date) {
                    selectDrag.current = null;
                    setDragSelection(null);
                  }
                }}
                onDoubleClick={event => {
                  if (!editable(date) || (event.target as HTMLElement).closest('button')) return;
                  const start = centeredSlotStart(event);
                  setFocusedSlot(null);
                  setDraft({ date, start, end: Math.min(1440, start + 60) });
                }}
                onDragOver={event => {
                  const next = target(event, date);
                  if (!next) {
                    setPreview(null);
                    return;
                  }
                  event.preventDefault();
                  event.dataTransfer.dropEffect = 'move';
                  setPreview(previous =>
                    previous?.date === next.date && previous.start === next.start && previous.end === next.end ? previous : next
                  );
                }}
                onDrop={event => {
                  const active = drag.current;
                  const next = target(event, date);
                  clear();
                  if (!active || !next) return;
                  event.preventDefault();
                  if (active.mode === 'move') {
                    if (date !== active.entry.date || next.start !== active.entry.block!.start) {
                      moveStudy(active.entry.id, date, next.start, next.end);
                    }
                  } else if (next.end !== active.entry.block!.end) {
                    if (active.entry.type === 'study') {
                      resizeStudy(active.entry.id, date, active.entry.block!.start, next.end);
                    } else {
                      addEvent({ date, commitmentId: active.entry.id, endMinute: next.end });
                    }
                  }
                }}
              >
                {ranges[index]
                  .map(({ start, end, derived }) => ({
                    start: Math.max(start, firstMinute),
                    end: Math.min(end, lastMinute),
                    derived
                  }))
                  .filter(({ start, end }) => start < end)
                  .map(({ start, end, derived }) => (
                    <div
                      className={'availability-band' + (derived ? ' class-gap' : '')}
                      role="img"
                      aria-label={
                        (derived ? 'Study between classes ' : 'Study availability ') + clockLabel(start) + ' to ' + clockLabel(end)
                      }
                      key={String(derived) + start + ':' + end}
                      style={{ top: top(start), height: height(end - start) }}
                    />
                  ))}
                {entries.flatMap(entry => {
                  if (!entry.block) return [];
                  const { start, end, lane, lanes } = entry.block;
                  const canMoveStudy = entry.type === 'study' && !entry.result && editable(date);
                  const isProvisional = entry.type === 'study' && !!entry.provisional && !entry.result && editable(date);
                  const isJustConfirmed = entry.type === 'study' && justConfirmedId === entry.id;
                  const menuOpen = isProvisional && openMenuId === entry.id;
                  const commitment = entry.block.event && s.commitments.find(item => item.id === entry.id);
                  const canResizeCommitment =
                    !!commitment &&
                    editable(date) &&
                    localParts(Date.parse(commitment.start), zone).date === date &&
                    localParts(Date.parse(commitment.end) - 1, zone).date === date;
                  const canResize = canMoveStudy || canResizeCommitment;
                  const courseCode = courses.get(entry.courseId || '');
                  const title = entryTitle(entry, courseCode);
                  const details = entry.label + ' · ' + entryTime(entry) + (entry.result ? ' · ' + entry.result : '');
                  const blockHeight = Math.max(18, Math.round(height(end - start) - 2));
                  const blockWidth = Math.max(40, colWidth / lanes - 4);
                  const density: 'full' | 'compact' | 'micro' =
                    blockHeight >= 46 && blockWidth >= 150
                      ? 'full'
                      : blockHeight >= 26 && blockWidth >= 82
                        ? 'compact'
                        : 'micro';
                  const showTextChange = density === 'full';
                  const showIconChange = density !== 'full' && blockWidth >= (courseCode ? 122 : 68);
                  const showInlineConfirm = blockWidth >= (courseCode ? 100 : 56);
                  const displayTitle = courseCode && density !== 'full' ? courseCode
                    : courseCode && !entry.title.startsWith(courseCode) ? courseCode + ' · ' + entry.title : entry.title;
                  return (
                    <div
                      className={
                        'time-event ' +
                        entryClass(entry) +
                        ' density-' + density +
                        (entry.result ? ' event-' + entry.result : '') +
                        (canMoveStudy ? ' is-movable' : '') +
                        (isJustConfirmed ? ' just-confirmed' : '') +
                        (menuOpen ? ' is-menu-open' : '') +
                        (blockHeight >= 65 && blockWidth >= 94 ? ' has-roomy-card' : '')
                      }
                      data-motion-id={entry.type + ':' + entry.id + (entry.block.event ? ':' + date : '')}
                      data-motion-version={[title, start, end, lane, lanes, entry.result, entry.provisional ? 'p' : 'c'].join(':')}
                      data-provisional={isProvisional ? 'true' : undefined}
                      data-density={density}
                      key={entry.type + entry.id}
                      style={{
                        ...entryStyle(entry),
                        top: top(start) + 1,
                        height: blockHeight,
                        left: 'calc(' + (lane / lanes) * 100 + '% + 2px)',
                        width: 'calc(' + 100 / lanes + '% - 4px)'
                      }}
                    >
                      <button
                        className={'time-event-body' + (isProvisional && (showInlineConfirm || showTextChange || showIconChange) ? ' has-provisional-controls' : '')}
                        aria-label={title + (isProvisional ? ' · Suggested · ' : ' · ') + details}
                        title={title + ' · ' + details}
                        onClick={e => {
                          e.stopPropagation();
                          setOpenMenuId(null);
                          selectEntry(entry);
                        }}
                        draggable={canMoveStudy}
                        onDragStart={canMoveStudy ? event => { setOpenMenuId(null); begin(event, entry, 'move'); } : undefined}
                        onDragEnd={clear}
                      >
                        <strong>{displayTitle}</strong>
                        {!isProvisional && blockHeight >= 38 && blockWidth >= 96 && (
                          <small className="time-event-hours">
                            {blockWidth >= 127 ? entryTime(entry) : clockLabel(start)}
                          </small>
                        )}
                        {isProvisional && density === 'full' && (
                          <small>{clockLabel(start)}</small>
                        )}
                      </button>
                      {isProvisional && (showInlineConfirm || showTextChange || showIconChange) && (
                        <div className="provisional-controls" onClick={e => e.stopPropagation()} onMouseDown={e => e.stopPropagation()}>
                          {(showTextChange || showIconChange) && (
                            <button
                              type="button"
                              className={'provisional-change' + (showTextChange ? '' : ' is-icon')}
                              aria-label={'Change ' + title}
                              title="Change suggestion"
                              aria-expanded={menuOpen}
                              aria-haspopup="menu"
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(menuOpen ? null : entry.id);
                              }}
                            >
                              {showTextChange ? 'Change' : <span aria-hidden="true">⇄</span>}
                            </button>
                          )}
                          {showInlineConfirm && (
                            <button
                              type="button"
                              className="provisional-confirm"
                              aria-label={'Confirm ' + title}
                              title="Confirm study session"
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(null);
                                confirmStudy(entry.id);
                              }}
                            >
                              ✓
                            </button>
                          )}
                        </div>
                      )}
                      {menuOpen && (
                        <ProvisionalChangeMenu
                          s={s}
                          sessionId={entry.id}
                          date={date}
                          durationMinutes={end - start}
                          isGeneral={entry.studyKind === 'general'}
                          alignLeft={week && index <= 1}
                          openUpward={start >= 18 * 60}
                          onSelect={selection => {
                            setOpenMenuId(null);
                            changeStudy(entry.id, selection);
                          }}
                          onDismiss={() => {
                            setOpenMenuId(null);
                            dismissStudy(entry.id);
                          }}
                          onClose={() => setOpenMenuId(null)}
                        />
                      )}
                      {canResize && (
                        <button
                          type="button"
                          className="resize-event"
                          aria-label={'Resize ' + entry.title}
                          title="Drag to resize duration (or click to edit)"
                          draggable
                          onDragStart={event => { setOpenMenuId(null); begin(event, entry, 'resize'); }}
                          onDragEnd={clear}
                          onClick={e => {
                            e.stopPropagation();
                            if (canMoveStudy) selectEntry(entry);
                            else addEvent({ date, commitmentId: entry.id });
                          }}
                        />
                      )}
                    </div>
                  );
                })}
                {hoverSlot?.date === date && !draft && !dragSelection && !preview && !focusedSlot && (
                  <div className="time-slot-hover" aria-hidden="true" style={{ top: top(hoverSlot.start), height: height(hoverSlot.end - hoverSlot.start) }}>
                    <span>+</span>
                  </div>
                )}
                {focusedSlot?.date === date && !draft && !dragSelection && !preview && (
                  <div
                    className="time-slot-focused"
                    data-focused-slot={date + ':' + focusedSlot.start}
                    style={{ top: top(focusedSlot.start), height: height(focusedSlot.end - focusedSlot.start) }}
                  >
                    <span>
                      {clockLabel(focusedSlot.start)}–{clockLabel(focusedSlot.end)}
                    </span>
                  </div>
                )}
                {dragSelection?.date === date && !preview && (
                  <div
                    className="time-drop-preview"
                    style={{ top: top(dragSelection.start), height: height(dragSelection.end - dragSelection.start) }}
                  >
                    {clockLabel(dragSelection.start)}–{clockLabel(dragSelection.end)} ({dragSelection.end - dragSelection.start} min)
                  </div>
                )}
                {draft?.date === date && !dragSelection && !preview && <div className="time-drop-preview calendar-draft-marker"
                  style={{ top: top(draft.start), height: height(draft.end - draft.start) }}>New block</div>}
                {date === now.date && now.minutes >= firstMinute && now.minutes < lastMinute && (
                  <div
                    className="now-line"
                    role="img"
                    aria-label={'Current time ' + clockLabel(now.minutes)}
                    style={{ top: top(now.minutes) }}
                  />
                )}
                {preview?.date === date && (
                  <div className="time-drop-preview" style={{ top: top(preview.start), height: height(preview.end - preview.start) }}>
                    {clockLabel(preview.start)}–{clockLabel(preview.end)} ({preview.end - preview.start} min)
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
