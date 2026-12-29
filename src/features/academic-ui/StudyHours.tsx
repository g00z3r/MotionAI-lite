import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import { availabilityClock } from '../../../shared/availabilityTime';
import { autoSchedulingEnabled, defaultStudyPlanning, todaySuggestionsEnabled } from '../../../shared/studyWorkload';
import type { Availability, StudentContext } from '../../../shared/types';
import { services } from '../../api';
import type { Save } from './CommandCentre';

const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const weekdays = [1, 2, 3, 4, 5];
type Hours = Pick<Availability, 'startTime' | 'endTime'>;

export function StudyHoursFields({ windows, onChange }: {
  windows: Availability[];
  onChange: (windows: Availability[]) => void;
}) {
  const [defaults, setDefaults] = useState<Hours>({ startTime: '16:00', endTime: '18:00' });
  const groups = new Map<string, Availability[]>();
  for (const window of windows) {
    const key = JSON.stringify([window.startTime, window.endTime]);
    groups.set(key, [...(groups.get(key) ?? []), window]);
  }
  const rows = groups.size ? [...groups.values()] : [[]];

  return <div className="study-hours-fields">
    {rows.map((group, index) => {
      const hours = group[0] ?? defaults;
      const selected = group.map(window => window.weekday);
      const ids = new Set(group.map(window => window.id));
      function update(nextDays: number[], range: Hours) {
        setDefaults(range);
        const next = nextDays.map(weekday => ({
          id: group.find(window => window.weekday === weekday)?.id ?? crypto.randomUUID(),
          weekday, startTime: range.startTime, endTime: range.endTime
        }));
        onChange(group.length ? windows.flatMap(window => window.id === group[0].id ? next
          : ids.has(window.id) ? [] : [window]) : next);
      }
      const hasWeekdays = weekdays.every(day => selected.includes(day));
      return <fieldset key={index} className="study-hours-row">
        <legend>{index === 0 ? 'Days and hours' : 'Other hours'}</legend>
        <div className="study-day-buttons">
          <button type="button" className="secondary" aria-pressed={hasWeekdays}
            onClick={() => update(hasWeekdays ? selected.filter(day => day > 5) : [...new Set([...selected, ...weekdays])], hours)}>
            Weekdays
          </button>
          {dayNames.map((name, index) => {
            const day = index + 1;
            const pressed = selected.includes(day);
            return <button key={name} type="button" className="secondary" aria-label={name} aria-pressed={pressed}
              onClick={() => update(pressed ? selected.filter(value => value !== day) : [...selected, day], hours)}>
              {name.slice(0, 3)}
            </button>;
          })}
        </div>
        <div className="form-grid">
          <label>From<WorkspaceDateField type="time" value={availabilityClock(hours.startTime) ?? ''} required={!!selected.length}
            onChange={event => update(selected, { ...hours, startTime: event.target.value })}/></label>
          <label>To<WorkspaceDateField type="time" value={hours.endTime === '24:00' ? '00:00' : availabilityClock(hours.endTime) ?? ''} required={!!selected.length}
            onChange={event => update(selected, { ...hours, endTime: event.target.value === '00:00' ? '24:00' : event.target.value })}/></label>
        </div>
      </fieldset>;
    })}
  </div>;
}

export function StudyHoursForm({ s, save, busy, close, openSettings }: {
  s: StudentContext;
  save: Save;
  busy: boolean;
  close: () => void;
  openSettings?: () => void;
}) {
  const [windows, setWindows] = useState(s.availability);
  const [automatic, setAutomatic] = useState(autoSchedulingEnabled(s.profile.studyPlanning));
  const { name, studyPreference, preferredSessionMinutes, classGapStudy, studyWorkload, workSchedule } = s.profile;
  return <form className="edit-form" onSubmit={event => {
    event.preventDefault();
    void save(() => services.saveStudyPreferences({ profile: {
      name, studyPreference, preferredSessionMinutes, classGapStudy, studyWorkload, workSchedule,
      studyPlanning: {
        ...defaultStudyPlanning, ...s.profile.studyPlanning,
        mode: automatic ? 'timed' : 'on-request',
        unscheduledSuggestions: todaySuggestionsEnabled(s.profile.studyPlanning),
        availabilityConfirmed: true
      }
    }, availability: windows }), 'Study hours saved.').then(close).catch(() => {});
  }}>
    <p className="settings-lead">Choose when studying fits your week. Motion can suggest blocks around your calendar.</p>
    <StudyHoursFields windows={windows} onChange={setWindows}/>
    <label className="check"><input type="checkbox" checked={automatic} onChange={event => setAutomatic(event.target.checked)}/> Suggest study blocks on my calendar</label>
    <div className="form-actions">
      <button disabled={busy}>Save study hours</button>
      {openSettings && <button type="button" className="text-button" onClick={openSettings}>More study settings</button>}
    </div>
  </form>;
}
