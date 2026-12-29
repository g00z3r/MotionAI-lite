import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useState } from 'react';
import { calendarDay } from '../../../shared/academicCalendar';
import { resolveClock, simulatedTimestampForDate } from '../../../shared/clock';
import type { StudentContext } from '../../../shared/types';
import { gradeFollowUps, readGradeSnoozes } from './GradeFollowUps';
import { clockLabel, dateInput, longDate, timestamp } from './workspaceDates';

const rates = [
  { value: 288, label: '1 day every 5 minutes' },
  { value: 1440, label: '1 day per minute' },
  { value: 5760, label: '1 day every 15 seconds' }
];

export function ClockPlayback({ s, initialTime }: { s: StudentContext; initialTime?: string }) {
  const timezone = s.profile.timezone;
  const clock = resolveClock(timezone, s.clock);
  const [from, setFrom] = useState(() => initialTime ?? dateInput(clock.nowIso, timezone));
  const [rate, setRate] = useState(1440);
  const [preview, setPreview] = useState<number | null>(null);
  const [anchor, setAnchor] = useState<{ wall: number; simulated: number } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!anchor) return;
    const timer = window.setInterval(() => setPreview(anchor.simulated + (Date.now() - anchor.wall) * rate), 250);
    return () => clearInterval(timer);
  }, [anchor, rate]);

  const shown = preview === null ? null : resolveClock(timezone, undefined, preview);
  const items = shown ? gradeFollowUps(s, shown.date, readGradeSnoozes(s)) : [];

  function startTime(): number | null {
    try {
      const next = Date.parse(timestamp(from, timezone));
      if (!Number.isFinite(next)) throw new Error('Invalid date');
      setError('');
      return next;
    } catch {
      setError('Choose a valid start date and time.');
      return null;
    }
  }

  return <section className="clock-playback">
    <p className="settings-lead">See when grade follow-ups would appear as time moves forward. Playback is read-only.</p>
    <div className="form-grid">
      <label>Start at<WorkspaceDateField type="datetime-local" value={from} onChange={event => {
        setFrom(event.target.value);
        setAnchor(null);
        setPreview(null);
        setError('');
      }}/></label>
      <label>Speed<select value={rate} onChange={event => {
        if (anchor) {
          const wall = Date.now();
          const simulated = anchor.simulated + (wall - anchor.wall) * rate;
          setAnchor({ wall, simulated });
          setPreview(simulated);
        }
        setRate(Number(event.target.value));
      }}>{rates.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
    </div>
    <div className="form-actions">
      <button type="button" onClick={() => {
        if (anchor) {
          setPreview(anchor.simulated + (Date.now() - anchor.wall) * rate);
          setAnchor(null);
          return;
        }
        const simulated = preview ?? startTime();
        if (simulated === null) return;
        setPreview(simulated);
        setAnchor({ wall: Date.now(), simulated });
      }}>{anchor ? 'Pause' : preview === null ? 'Play timelapse' : 'Resume'}</button>
      <button type="button" className="secondary" onClick={() => {
        const current = preview ?? startTime();
        if (current === null) return;
        const local = resolveClock(timezone, undefined, current);
        const next = simulatedTimestampForDate(calendarDay(local.date, 1), local.minutes, timezone);
        setPreview(Date.parse(next));
        setAnchor(null);
      }}>Step one day</button>
      {preview !== null && <button type="button" className="text-button" onClick={() => {
        setAnchor(null);
        setPreview(null);
      }}>Reset preview</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {shown && <div className="clock-preview-readout">
      <h3>{longDate(shown.date)}</h3>
      <time dateTime={shown.nowIso}>{clockLabel(shown.minutes)} · {timezone}</time>
      {items.length ? <><h4>Grades to check</h4><ul>{items.map(item => <li key={item.id}>{item.title}</li>)}</ul></>
        : <p>No grade follow-ups on this day.</p>}
    </div>}
  </section>;
}
