import { useEffect, useMemo, useRef, useState } from 'react';
import type { StudentContext } from '../../../shared/types';
import { timedBlocks } from './calendarLayout';

const hourLabel = (h: number) => `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`;
const fmtMin = (m: number) => {
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  return `${h % 12 || 12}:${mm}${h < 12 ? 'a' : 'p'}`;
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

export function HourlyCalendar({ s, days }: { s: StudentContext; days: string[] }) {
  const scroll = useRef<HTMLDivElement>(null);
  const [expandedDay, setExpandedDay] = useState<string | null>(null);

  const dayBlocks = useMemo(() => days.map(day => ({ day, blocks: timedBlocks(s, day) })), [s, days]);

  useEffect(() => {
    const earliest = dayBlocks.flatMap(d => d.blocks).reduce((min, b) => Math.min(min, b.start), Infinity);
    const targetHour = Number.isFinite(earliest) ? Math.max(6, Math.min(13, Math.floor(earliest / 60) - 1)) : 8;
    scroll.current?.scrollTo({ top: targetHour * 64 });
  }, [days[0]]);

  const hasDeadlines = days.some(day => s.assessments.some(a => a.dueDate === day));

  return (
    <div className="hourly-calendar">
      <div className="hourly-head">
        <div className="timezone-label" title={s.profile.timezone}>{shortTz(s.profile.timezone)}</div>
        {days.map(day => (
          <div className={`hourly-day ${day === s.today ? 'today' : ''}`} key={day}>
            <span>{new Intl.DateTimeFormat('en', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${day}T12:00Z`))}</span>
            <strong>{Number(day.slice(-2))}</strong>
          </div>
        ))}
      </div>

      {hasDeadlines && (
        <div className="deadline-strip" aria-label="Fixed academic deadlines">
          <span className="deadline-strip-label">Deadlines</span>
          {days.map(day => {
            const list = s.assessments.filter(a => a.dueDate === day);
            const first = list[0];
            const extra = list.length - 1;
            const course = first ? s.courses.find(c => c.id === first.courseId) : undefined;
            const urgency = first ? deadlineUrgency(first.dueDate, s.today, first.gradePercent !== null) : 'upcoming';
            return (
              <div className="deadline-cell" key={day}>
                {first && (
                  <article
                    data-motion-id={`Deadline:${first.id}`}
                    data-motion-version={JSON.stringify(first)}
                    className={`deadline-pill ${urgency}`}
                    style={{ borderLeftColor: course?.color || '#d3944e' }}
                    title={`${course?.name || ''} · ${first.title} (${first.weightPercent}%) · Fixed deadline`}
                  >
                    <span className="deadline-title">
                      <span aria-hidden="true">🔒</span> {course?.code} · {first.title}
                    </span>
                    <small>{first.weightPercent}%{urgency === 'due-today' ? ' · Today' : urgency === 'overdue' ? ' · Check status' : ''}</small>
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
                      return (
                        <div key={a.id} className="deadline-popover-row">
                          <span style={{ color: c?.color }}>{c?.code}</span>
                          <strong>{a.title}</strong>
                          <small>{a.weightPercent}%</small>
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
              {blocks.map(x => {
                const session = x.kind === 'Study' ? s.sessions.find(item => item.id === x.id) : undefined;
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
                const heightPx = Math.max(28, ((x.end - x.start) / 60) * 64);
                const compact = heightPx < 44;
                const accent = course?.color || '#7c65d3';
                const bg = x.kind === 'Commitment' ? '#eef0f5' : `${accent}16`;
                const borderColor = x.kind === 'Commitment' ? '#9aa0b2' : accent;

                return (
                  <article
                    data-motion-id={`${x.kind}:${x.id}`}
                    data-motion-version={JSON.stringify([x.title, x.start, x.end, session?.status, session?.date])}
                    className={`positioned-event ${x.kind === 'Commitment' ? 'event-fixed' : 'event-adaptive'} state-${state} ${compact ? 'event-compact' : ''}`}
                    key={x.id}
                    style={{
                      top: (x.start / 60) * 64,
                      height: heightPx,
                      left: `calc(${(x.lane / x.lanes) * 100}% + 2px)`,
                      width: `calc(${100 / x.lanes}% - 4px)`,
                      backgroundColor: bg,
                      borderColor: x.kind === 'Commitment' ? '#cfd4e0' : `${accent}55`,
                      borderLeftColor: borderColor
                    }}
                    title={`${course ? `${course.name} — ` : ''}${x.title} (${fmtMin(x.start)}–${fmtMin(x.end)})${state === 'unconfirmed' ? ' · Unconfirmed' : ''}`}
                  >
                    <div className="event-top">
                      <small>
                        {x.kind === 'Commitment' ? '🔒 Protected' : course?.code || 'Study'}
                        {state === 'completed' ? ' · ✓' : state === 'unconfirmed' ? ' · Unconfirmed' : state === 'missed' ? ' · Missed' : ''}
                      </small>
                      <span className="event-time">{fmtMin(x.start)}–{fmtMin(x.end)}</span>
                    </div>
                    <strong>{course && !compact ? `${course.name} — ${x.title}` : x.title}</strong>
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
