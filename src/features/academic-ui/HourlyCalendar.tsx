import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudentContext } from '../../../shared/types';
import { academicDeadlines, calendarWeekday, eventLabels } from '../../../shared/academicCalendar';
import { overlapsLocalDates } from '../../../shared/calendarTime';
import { timedBlocks, zonedParts } from './calendarLayout';

const weekdayLabel = new Intl.DateTimeFormat('en',{weekday:'short',timeZone:'UTC'});
const minutes = (clock:string)=>Number(clock.slice(0,2))*60+Number(clock.slice(3));
const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
const fmtMin = (m: number) => {
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  return `${h % 12 || 12}:${mm} ${h < 12 || h === 24 ? 'AM' : 'PM'}`;
};
function shortTz(tz: string): string {
  if (/Toronto|New_York|Detroit|Montreal/i.test(tz)) return 'ET';
  if (/Chicago|Winnipeg/i.test(tz)) return 'CT';
  if (/Denver|Edmonton/i.test(tz)) return 'MT';
  if (/Los_Angeles|Vancouver/i.test(tz)) return 'PT';
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' })
      .formatToParts(new Date())
      .find(p => p.type === 'timeZoneName')?.value || tz;
  } catch {
    return tz;
  }
}
function diffDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000);
}
function deadlineUrgency(dueDate: string, today: string, graded: boolean): 'overdue' | 'due-today' | 'due-soon' | 'upcoming' {
  if (graded) return 'upcoming';
  const delta = diffDays(today, dueDate);
  if (delta < 0) return 'overdue';
  if (delta === 0) return 'due-today';
  if (delta <= 3) return 'due-soon';
  return 'upcoming';
}

// Consistent muted course colour palette with accessible dark ink
function courseTheme(courseId: string, fallbackColor?: string): { bg: string; accent: string; ink: string } {
  if (courseId === 'calculus' || fallbackColor === '#7a6cf0') return { bg: '#f1edfd', accent: '#7a6cf0', ink: '#342764' };
  if (courseId === 'cs' || fallbackColor === '#3e9986') return { bg: '#e8f6f2', accent: '#3e9986', ink: '#1a4a40' };
  if (courseId === 'physics' || fallbackColor === '#508cce') return { bg: '#eaf3fb', accent: '#508cce', ink: '#1b3f66' };
  if (courseId === 'psych' || fallbackColor === '#d3944e') return { bg: '#fdf2e7', accent: '#d3944e', ink: '#633e18' };
  const accent = fallbackColor || '#7c65d3';
  return { bg: `${accent}18`, accent, ink: '#322b45' };
}

function cleanTaskTitle(title: string): string {
  return title
    .replace(/^Prepare:\s*Midterm$/i, 'Midterm review')
    .replace(/^Prepare:\s*Final exam$/i, 'Exam preparation')
    .replace(/^Prepare:\s*/i, '')
    .replace(/^Catch-up study$/i, 'Lecture catch-up')
    .replace(/^Weekly study$/i, 'Concept review');
}

export function HourlyCalendar({ s, days, showOpportunities=false }: { s: StudentContext; days: string[];showOpportunities?:boolean }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const dayBlocks = useMemo(() => days.map(day => ({ day, blocks: timedBlocks(s, day,showOpportunities) })), [s, days,showOpportunities]);

  const earliestMinute = useMemo(
    () => dayBlocks.flatMap(d => d.blocks).reduce((min, b) => Math.min(min, b.start), Infinity),
    [dayBlocks]
  );

  useEffect(() => {
    const targetHour = Number.isFinite(earliestMinute) ? Math.max(6, Math.min(13, Math.floor(earliestMinute / 60) - 1)) : 8;
    scroll.current?.scrollTo({ top: targetHour * 64 });
  }, [days[0], earliestMinute]);

  const deadlines=academicDeadlines(s);
  const hasDeadlines = days.some(day => deadlines.some(a => a.dueDate === day));

  return (
    <div className="hourly-calendar">
      <div className="hourly-head">
        <div className="timezone-label" title={s.profile.timezone}>{shortTz(s.profile.timezone)}</div>
        {days.map(day => (
          <div className={`hourly-day ${day === s.today ? 'today' : ''}`} key={day}>
            <span>{weekdayLabel.format(new Date(`${day}T12:00Z`))}</span>
            <strong>{Number(day.slice(-2))}</strong>
          </div>
        ))}
      </div>

      {s.commitments.some(event=>event.allDay&&overlapsLocalDates(event.start,event.end,days[0],days.at(-1)!,s.profile.timezone))&&
        <div className="untimed-row" aria-label="All-day events"><span>All day</span>{days.map(day=><div key={day}>{s.commitments.filter(event=>event.allDay&&overlapsLocalDates(event.start,event.end,day,day,s.profile.timezone)).map(event=>
          <article className="flex-task all-day-event" key={event.id}><small>{eventLabels[event.category||'personal']}</small><strong>{event.title}</strong></article>)}</div>)}</div>}
      {hasDeadlines && (
        <div className="deadline-strip" aria-label="Fixed academic deadlines">
          <span className="deadline-strip-label">Deadlines</span>
          {days.map(day => {
            const list = deadlines.filter(a => a.dueDate === day);
            const first = list[0];
            const extra = list.length - 1;
            const course = first ? s.courses.find(c => c.id === first.courseId) : undefined;
            const urgency = first ? deadlineUrgency(first.dueDate, s.today, first.gradePercent !== null) : 'upcoming';
            const firstTime = first?.start && first?.end
              ? `${fmtMin(zonedParts(first.start, s.profile.timezone).minute)}–${fmtMin(zonedParts(first.end, s.profile.timezone).minute)}`
              : '';
            return (
              <div className="deadline-cell" key={day}>
                {first && (
                  <article
                    data-motion-id={`Deadline:${first.id}`}
                    data-motion-version={JSON.stringify(first)}
                    className={`deadline-pill ${urgency}`}
                    style={{ borderLeftColor: course?.color || '#d3944e' }}
                    title={`${course?.name || ''} (${course?.code || ''}) · ${first.title}${firstTime ? ` · ${firstTime}` : ''} (${first.weightPercent===null?'weight unresolved':first.weightPercent+'%'}) · Fixed deadline`}
                  >
                    <span className="deadline-title">
                      <span aria-hidden="true">🔒</span> {course?.code} · {first.title}
                    </span>
                    <small>{firstTime ? `${firstTime} · ` : ''}{first.weightPercent===null?'Weight unresolved':first.weightPercent+'%'}{urgency === 'due-today' ? ' · Today' : urgency === 'overdue' ? ' · Check status' : ''}</small>
                  </article>
                )}
                {extra > 0 && (
                  <button
                    type="button"
                    className="deadline-more"
                    onClick={() => setExpandedDay(expandedDay === day ? null : day)}
                  >
                    +{extra} more
                  </button>
                )}
                {expandedDay === day && list.length > 1 && (
                  <div className="deadline-popover" role="dialog" aria-label={`Deadlines on ${day}`}>
                    {list.map(a => {
                      const c = s.courses.find(x => x.id === a.courseId);
                      const aTime = a.start && a.end
                        ? `${fmtMin(zonedParts(a.start, s.profile.timezone).minute)}–${fmtMin(zonedParts(a.end, s.profile.timezone).minute)}`
                        : '';
                      return (
                        <div key={a.id} className="deadline-popover-row">
                          <span style={{ color: c?.color }}>{c?.code}</span>
                          <strong>{a.title}</strong>
                          <small>{aTime ? `${aTime} · ` : ''}{a.weightPercent===null?'Weight unresolved':a.weightPercent+'%'}</small>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div className="hour-scroll" ref={scroll}>
        <div className="hourly-body">
          <div className="hour-labels">
            {Array.from({ length: 24 }, (_, h) => (
              <span style={{ top: h * 64 }} key={h}>{hourLabel(h)}</span>
            ))}
          </div>
          {dayBlocks.map(({ day, blocks }) => (
            <div className={`hour-track ${day === s.today ? 'is-today-track' : ''}`} key={day}>
              {Array.from({ length: 24 }, (_, h) => (
                <div className="hour-line" style={{ top: h * 64 }} key={h} />
              ))}
              {day>=s.semester.start&&day<=s.semester.end&&s.availability.filter(window=>window.weekday===calendarWeekday(day)).map(window=><div
                key={window.id} className="calendar-availability" role="img" aria-label={`Study availability ${fmtMin(minutes(window.startTime))} to ${fmtMin(minutes(window.endTime))}`}
                style={{top:minutes(window.startTime)*64/60,height:(minutes(window.endTime)-minutes(window.startTime))*64/60}}/>)}
              {blocks.map(x => {
                const isCommitment = !!x.event;
                const isAssessment = x.kind === 'Assessment';
                const isAcademicClass = !isCommitment&&!['Study','Opportunity','Assessment'].includes(x.kind);
                const isFixed = x.kind!=='Study'&&x.kind!=='Opportunity';
                const session = !isFixed ? s.sessions.find(item => item.id === x.id) : undefined;
                const assessment = isAssessment ? deadlines.find(item => item.id === x.id) : undefined;
                const course = s.courses.find(c => c.id === x.courseId);
                const state = session
                  ? session.status === 'completed'
                    ? 'completed'
                    : session.status === 'missed'
                      ? 'missed'
                      : session.date < s.today
                        ? 'unconfirmed'
                        : 'upcoming'
                  : 'fixed';
                const duration = Math.max(1, x.end - x.start);
                // Exact proportional height minus 2px breathing gap so neighboring blocks NEVER visually overlap
                const heightPx = Math.max(14, (duration / 60) * 64 - 2);
                const tier = duration < 20 ? 'micro' : duration < 30 ? 'short' : duration < 60 ? 'medium' : 'long';
                const theme = isCommitment ? { bg: '#f2f3f6', accent: '#8e95a8', ink: '#3b404d' } : courseTheme(x.courseId, course?.color);
                const taskLabel = x.kind!=='Study' ? `${x.kind}: ${x.title}` : cleanTaskTitle(x.title);
                const primaryLabel = isCommitment ? x.kind+' · '+x.title : (course?.name || taskLabel);
                const timeRange = `${fmtMin(x.start)}–${fmtMin(x.end)}`;
                const weightLabel = assessment?.weightPercent!=null ? `${assessment.weightPercent}%` : '';
                const tooltip = isAcademicClass ? `${course?.name||''} · ${x.kind}: ${x.title} · ${timeRange} · Protected class` : x.kind==='Opportunity' ? `${x.title} · ${timeRange} · Optional opportunity, availability is not reserved` : isCommitment
                  ? `${x.title} · ${timeRange} (${duration} min) · Protected commitment`
                  : isAssessment
                    ? `🔒 ${course?.name || ''} (${course?.code || ''}) · ${x.title} · ${timeRange} · ${weightLabel} · Fixed assessment`
                    : `${course?.name || 'Study'} (${course?.code || ''}) · ${taskLabel} · ${timeRange} (${duration} min)${state === 'completed' ? ' · Completed' : state === 'unconfirmed' ? ' · Unconfirmed' : state === 'missed' ? ' · Skipped' : ''}`;

                return (
                  <article
                    data-motion-id={`${x.kind}:${x.id}`}
                    data-motion-version={JSON.stringify([x.title, x.start, x.end, session?.status, session?.date, assessment?.weightPercent])}
                    className={`positioned-event ${isFixed ? 'event-fixed' : 'event-adaptive'} ${isAssessment ? 'event-assessment' : ''} ${isAcademicClass?'event-class':x.kind==='Opportunity'?'event-opportunity':''} tier-${tier} state-${state}`}
                    key={`${x.kind}-${x.id}`}
                    style={{
                      top: (x.start / 60) * 64 + 1,
                      height: heightPx,
                      left: `calc(${(x.lane / x.lanes) * 100}% + 2px)`,
                      width: `calc(${100 / x.lanes}% - 4px)`,
                      backgroundColor: theme.bg,
                      borderLeftColor: theme.accent,
                      ...(isAssessment ? { borderColor: `${theme.accent}55`, borderLeftColor: theme.accent } : {}),
                      color: theme.ink
                    }}
                    title={tooltip}
                  >
                    {tier === 'micro' && (
                      <strong className="ev-line">{isFixed ? `🔒 ${primaryLabel}` : primaryLabel}</strong>
                    )}
                    {tier === 'short' && (
                      <strong className="ev-line">
                        {isAssessment ? `🔒 ${primaryLabel} · ${taskLabel}` : isCommitment ? `🔒 ${primaryLabel}` : `${primaryLabel} · ${duration}m`}
                      </strong>
                    )}
                    {tier === 'medium' && (
                      <>
                        <div className="ev-head">
                          <strong className="ev-line">{isFixed ? `🔒 ${primaryLabel}` : primaryLabel}</strong>
                          {isAssessment && weightLabel && <span className="ev-badge">{weightLabel}</span>}
                          {state === 'completed' && <span className="ev-badge done" aria-label="Completed">✓</span>}
                          {state === 'unconfirmed' && <span className="ev-badge unconf" aria-label="Unconfirmed">•</span>}
                        </div>
                        <span className="ev-sub">
                          {isAssessment ? `${taskLabel} · ${timeRange}` : isCommitment ? timeRange : `${taskLabel} · ${duration} min`}
                        </span>
                      </>
                    )}
                    {tier === 'long' && (
                      <>
                        <div className="ev-head">
                          <strong className="ev-line">{isFixed ? `🔒 ${primaryLabel}` : primaryLabel}</strong>
                          {isAssessment && weightLabel && <span className="ev-badge">{weightLabel}</span>}
                          {state === 'completed' && <span className="ev-badge done" aria-label="Completed">✓</span>}
                          {state === 'unconfirmed' && <span className="ev-badge unconf" aria-label="Unconfirmed">Unconfirmed</span>}
                        </div>
                        <span className="ev-sub">
                          {isAssessment ? taskLabel : isCommitment ? `${duration} min` : `${taskLabel} · ${duration} min`}
                        </span>
                        <small className="ev-time">{timeRange}</small>
                      </>
                    )}
                  </article>
                );
              })}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
