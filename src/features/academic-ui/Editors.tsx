import { useEffect, useRef, useState } from 'react';
import type { Availability, StudentContext, StudyPlanning, StudyWorkload } from '../../../shared/types';
import { assessmentKindLabels, autoSchedulingEnabled, defaultStudyPlanning, defaultStudyWorkload, sameStudyPreferences, todaySuggestionsEnabled } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import { AvailabilityEditor } from './AvailabilityEditor';
import { availabilityClock } from '../../../shared/availabilityTime';
import { DocumentText } from './DocumentText';
import { OnboardingFlow } from './OnboardingFlow';
import { clockLabel, clockMinute } from './workspaceDates';

export type EditorProps = {
  s: StudentContext;
  save: Save;
  dirty: (value: boolean, owner?: string) => boolean | void;
  isDirty?: boolean;
  openImport?: () => void;
  refresh?: () => Promise<void>;
};

const workloadProfiles = [
  { label: 'Light · 6 hours / week', minutes: 360 },
  { label: 'Moderate · 10 hours / week', minutes: 600 },
  { label: 'Balanced · 12 hours / week', minutes: 720 },
  { label: 'Intensive · 20 hours / week', minutes: 1200 }
];
const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const shortDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function formatWindowRange(window: Availability): string {
  const start = availabilityClock(window.startTime);
  const end = availabilityClock(window.endTime, true);
  if (!start || !end) return `${window.startTime}–${window.endTime}`;
  const from = clockLabel(clockMinute(start));
  const to = end === '24:00' ? '12:00 AM' : clockLabel(clockMinute(end));
  return `${from}–${to}`;
}

function formatClockText(value: string): string {
  if (!value || value === '24:00') return 'midnight';
  const clock = availabilityClock(value);
  return clock ? clockLabel(clockMinute(clock)) : value;
}

export function Profile({ s, save, dirty: markDirty }: EditorProps) {
  const [profile, setProfile] = useState(s.profile);
  const [availability, setAvailability] = useState(s.availability);
  const [customWeekly, setCustomWeekly] = useState(false);
  const previousSaved = useRef({ profile: s.profile, availability: s.availability });

  const workload = profile.studyWorkload ?? defaultStudyWorkload;
  const planning = profile.studyPlanning ?? defaultStudyPlanning;
  const changeWorkload = (patch: Partial<StudyWorkload>) =>
    setProfile({ ...profile, studyWorkload: { ...workload, ...patch } });
  const changePlanning = (patch: Partial<StudyPlanning>) =>
    setProfile({ ...profile, studyPlanning: { ...planning, ...patch } });

  const changed = !sameStudyPreferences(profile, availability, s.profile, s.availability);
  useEffect(() => { markDirty(changed, 'availability-draft'); }, [changed]);
  useEffect(() => {
    const saved = previousSaved.current;
    previousSaved.current = { profile: s.profile, availability: s.availability };
    if (sameStudyPreferences(profile, availability, saved.profile, saved.availability)) {
      setProfile(s.profile);
      setAvailability(s.availability);
    }
  }, [s.profile, s.availability]);

  const selectedPreset = workloadProfiles.find(item => item.minutes === workload.weeklyMinutes);
  const protectedCount = workload.restDays.length + workload.protectedEvenings.length;
  const configuredDays = new Set(availability.map(w => w.weekday)).size;

  return <form
    id="availability-draft"
    className="settings-stack"
    onSubmit={async e => {
      e.preventDefault();
      try {
        await save(async () => {
          const normalized = availability.map(window => {
            const startTime = availabilityClock(window.startTime);
            const endTime = availabilityClock(window.endTime, true);
            if (!startTime || !endTime || startTime >= endTime) {
              throw new Error('Choose a From time earlier than the To time for each study window.');
            }
            return { ...window, startTime, endTime };
          }).sort((a, b) => a.weekday - b.weekday || a.startTime.localeCompare(b.startTime));
          if (normalized.some((row, i) => i > 0 && normalized[i - 1].weekday === row.weekday && normalized[i - 1].endTime > row.startTime)) {
            throw new Error('Study availability windows overlap. Adjust them before saving.');
          }
          await services.saveStudyPreferences({
            profile: {
              name: profile.name,
              preferredSessionMinutes: profile.preferredSessionMinutes,
              studyPreference: profile.studyPreference,
              classGapStudy: profile.classGapStudy,
              studyWorkload: workload,
              studyPlanning: profile.studyPlanning,
              workSchedule: profile.workSchedule
            },
            availability: normalized
          });
        }, 'Preferences saved.');
        markDirty(false, 'availability-draft');
      } catch {}
    }}
  >
    <section className="settings-section">
      <h2>Study planning</h2>
      <p className="settings-lead">Choose how Motion helps pace your work alongside the study blocks you add yourself.</p>

      <div className="planning-toggles">
        <label className="planning-toggle-card">
          <input
            type="checkbox"
            checked={autoSchedulingEnabled(profile.studyPlanning)}
            onChange={e => changePlanning({
              mode: e.target.checked ? 'timed' : 'on-request',
              ...(profile.studyPlanning?.mode === 'flexible' && profile.studyPlanning.unscheduledSuggestions === undefined
                ? { unscheduledSuggestions: true }
                : {})
            })}
          />
          <span>
            <strong>Automatically suggest study times on my calendar</strong>
            <small>
              Places tentative study recommendations in open hours so you can confirm, change, move, or dismiss them. Turn off to add study blocks manually only.
            </small>
          </span>
        </label>

        <label className="planning-toggle-card">
          <input
            type="checkbox"
            checked={todaySuggestionsEnabled(profile.studyPlanning)}
            onChange={e => changePlanning({
              mode: autoSchedulingEnabled(profile.studyPlanning) ? 'timed' : 'on-request',
              unscheduledSuggestions: e.target.checked
            })}
          />
          <span>
            <strong>Show unscheduled recommendations in Today</strong>
            <small>
              Lists recommended upcoming work in Today without reserving calendar slots. Works whether automatic scheduling is on or off.
            </small>
          </span>
        </label>
      </div>
      {profile.studyPlanning?.mode === 'flexible' && (
        <p className="quiet" style={{ marginTop: 'var(--s2)' }}>
          Your previous daily suggestion preference is preserved. Saving any change above updates it smoothly without affecting your saved sessions.
        </p>
      )}

      <div className="form-grid" style={{ marginTop: 'var(--s3)' }}>
        <label>
          Weekly study pace
          <select
            value={customWeekly ? 'custom' : selectedPreset?.minutes ?? 'custom'}
            onChange={e => {
              const isCustom = e.target.value === 'custom';
              setCustomWeekly(isCustom);
              if (!isCustom) changeWorkload({ weeklyMinutes: Number(e.target.value) });
            }}
          >
            {workloadProfiles.map(item => <option key={item.minutes} value={item.minutes}>{item.label}</option>)}
            <option value="custom">Custom amount</option>
          </select>
        </label>
        {(customWeekly || !selectedPreset) && (
          <label>
            Weekly study limit (minutes)
            <input
              required
              type="number"
              min={0}
              max={2400}
              value={workload.weeklyMinutes}
              onChange={e => changeWorkload({ weeklyMinutes: e.target.valueAsNumber })}
            />
          </label>
        )}
        <label>
          Best time of day to study
          <select
            value={profile.studyPreference}
            onChange={e => setProfile({ ...profile, studyPreference: e.target.value as typeof profile.studyPreference })}
          >
            <option value="morning">Morning</option>
            <option value="afternoon">Afternoon</option>
            <option value="evening">Evening</option>
          </select>
        </label>
      </div>
    </section>

    <section className="settings-section">
      <div className="section-heading">
        <div>
          <h2>Weekly study hours</h2>
          <p className="settings-lead" style={{ marginBottom: 0 }}>
            {configuredDays > 0
              ? `Hours set on ${configuredDays} ${configuredDays === 1 ? 'day' : 'days'} a week${profile.classGapStudy?.enabled ? ' · Gaps between classes enabled' : ''}.`
              : profile.classGapStudy?.enabled
                ? 'No regular study windows set yet · Gaps between classes enabled.'
                : 'No study hours set yet. Add your available times to check weekly workload capacity.'}
          </p>
        </div>
      </div>

      <div className="hours-summary-grid" aria-label="Current weekly study hours summary">
        {shortDays.map((short, idx) => {
          const dayWindows = availability.filter(w => w.weekday === idx + 1);
          const isRest = workload.restDays.includes(idx + 1);
          return <div className="hours-summary-day" key={short}>
            <strong>{short}</strong>
            <span>
              {isRest ? 'Day off' : dayWindows.length ? dayWindows.map(formatWindowRange).join(', ') : 'No hours'}
            </span>
          </div>;
        })}
      </div>

      <details className="workspace-disclosure">
        <summary>Edit weekly study hours and campus gaps</summary>
        <div className="disclosure-body">
          <AvailabilityEditor
            windows={availability}
            onChange={setAvailability}
            classGapStudy={profile.classGapStudy}
            onGapChange={classGapStudy => setProfile({ ...profile, classGapStudy })}
          />
        </div>
      </details>
    </section>

    <details className="settings-disclosure">
      <summary>
        Protected time &amp; daily limits
        <small>
          Up to {Math.round(workload.dailyMinutes / 60 * 10) / 10} hr/day · Finish by {formatClockText(workload.latestFinish)}
          {protectedCount > 0 ? ` · ${protectedCount} protected` : ''}
        </small>
      </summary>
      <div className="disclosure-body">
        <div className="form-grid">
          <label>
            Daily study limit (minutes)
            <input
              required
              type="number"
              min={0}
              max={360}
              value={workload.dailyMinutes}
              onChange={e => changeWorkload({ dailyMinutes: e.target.valueAsNumber })}
            />
          </label>
          <label>
            Finish studying by
            <input
              type="time"
              value={workload.latestFinish === '24:00' ? '' : workload.latestFinish}
              onChange={e => changeWorkload({ latestFinish: e.target.value || '24:00' })}
            />
          </label>
        </div>

        {(['restDays', 'protectedEvenings'] as const).map(key => (
          <fieldset key={key}>
            <legend>{key === 'restDays' ? 'Full days off (no study)' : 'Evenings off (from 5:00 PM)'}</legend>
            <div className="day-pill-group">
              {dayNames.map((name, i) => (
                <label key={name} className="day-pill">
                  <input
                    type="checkbox"
                    checked={workload[key].includes(i + 1)}
                    onChange={e => changeWorkload({
                      [key]: e.target.checked
                        ? [...workload[key], i + 1].sort((a, b) => a - b)
                        : workload[key].filter(day => day !== i + 1)
                    })}
                  />
                  <span aria-hidden="true">{shortDays[i]}</span>
                  <span className="sr-only">{name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}

        <label>
          <input
            type="checkbox"
            checked={!!workload.preferWeekends}
            onChange={e => changeWorkload({ preferWeekends: e.target.checked })}
          />
          Prefer studying on weekends when available
        </label>
      </div>
    </details>

    <details className="settings-disclosure">
      <summary>
        Variable work schedule{profile.workSchedule ? ' · Active' : ''}
        <small>Mark study beyond your known work roster as tentative and set shift reminders</small>
      </summary>
      <div className="disclosure-body">
        <label>
          <input
            type="checkbox"
            checked={!!profile.workSchedule}
            onChange={e => setProfile({ ...profile, workSchedule: e.target.checked ? {} : null })}
          />
          My work shifts change from week to week or month to month
        </label>
        {profile.workSchedule && <>
          <p className="quiet">Add confirmed shifts in Calendar. Study beyond your known roster date stays tentative.</p>
          <div className="form-grid">
            <label>
              Shifts known through
              <input
                type="date"
                value={profile.workSchedule.knownThrough || ''}
                onChange={e => setProfile({
                  ...profile,
                  workSchedule: { ...profile.workSchedule, knownThrough: e.target.value || undefined }
                })}
              />
            </label>
            <label>
              Remind me in Today on
              <input
                type="date"
                value={profile.workSchedule.reminderOn || ''}
                onChange={e => setProfile({
                  ...profile,
                  workSchedule: { ...profile.workSchedule, reminderOn: e.target.value || undefined }
                })}
              />
            </label>
          </div>
        </>}
      </div>
    </details>

    <details className="settings-disclosure">
      <summary>
        Advanced planning &amp; profile
        <small>Student name, maximum session length, exam lead times, breaks &amp; optional review</small>
      </summary>
      <div className="disclosure-body">
        <div className="form-grid">
          <label>
            Your name
            <input required value={profile.name} onChange={e => setProfile({ ...profile, name: e.target.value })}/>
          </label>
          <label>
            Maximum session length (minutes)
            <input
              required
              type="number"
              min={5}
              max={240}
              value={profile.preferredSessionMinutes}
              onChange={e => setProfile({ ...profile, preferredSessionMinutes: Number(e.target.value) })}
            />
          </label>
        </div>

        {profile.studyPlanning && <>
          <fieldset>
            <legend>Start preparing ahead of exams (days before)</legend>
            <div className="form-grid">
              {(Object.entries(planning.preparationDays) as [keyof StudyPlanning['preparationDays'], number][]).map(([kind, days]) => (
                <label key={kind}>
                  {assessmentKindLabels[kind]}
                  <input
                    type="number"
                    required
                    min={1}
                    max={42}
                    value={days}
                    onChange={e => changePlanning({
                      preparationDays: { ...planning.preparationDays, [kind]: e.currentTarget.valueAsNumber }
                    })}
                  />
                </label>
              ))}
            </div>
          </fieldset>

          <label>
            <input
              type="checkbox"
              checked={!!profile.studyPlanning?.optionalReview}
              onChange={e => changePlanning({ optionalReview: e.target.checked })}
            />
            Suggest short optional course review during quieter weeks
          </label>

          <label>
            <input
              type="checkbox"
              checked={!!profile.studyPlanning?.requireBreaks}
              onChange={e => changePlanning({ requireBreaks: e.target.checked })}
            />
            Leave a minimum break between back-to-back timed sessions
          </label>
        </>}

        {(!profile.studyPlanning || !!planning.requireBreaks) && (
          <label style={{ maxWidth: '18rem' }}>
            Minimum break between timed sessions (minutes)
            <input
              required
              type="number"
              min={5}
              max={30}
              value={workload.minimumBreak}
              onChange={e => changeWorkload({ minimumBreak: e.target.valueAsNumber })}
            />
          </label>
        )}
      </div>
    </details>

    <div className="settings-save-bar">
      <span className="quiet" role="status" aria-live="polite">
        {changed ? 'You have unsaved preference changes.' : 'All preferences are saved.'}
      </span>
      <button>Save preferences</button>
    </div>
  </form>;
}

export function Documents({ s, save, dirty: markDirty, forCourse }: EditorProps & { forCourse: string }) {
  const dirty = (value: boolean) => markDirty(value, 'library-draft');
  const [readingId, setReadingId] = useState('');
  const [courseId, setCourseId] = useState(forCourse);
  const [title, setTitle] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [replaceId, setReplaceId] = useState<string | undefined>();
  const [drag, setDrag] = useState(false);

  function choose(f: File | undefined) {
    if (f) {
      setFile(f);
      if (!title) setTitle(f.name);
      dirty(true);
    }
  }
  const documents = s.documents.filter(d => d.courseId === forCourse);

  return <>
    <h3>Saved documents</h3>
    {readingId && s.documents.some(d => d.id === readingId) && (
      <DocumentText key={readingId} id={readingId} close={() => setReadingId('')}/>
    )}
    {!documents.length && <p className="muted">No documents saved for this course yet.</p>}
    {documents.map(d => (
      <div className="session" key={d.id}>
        <div>
          <strong>{d.title}</strong>
          <p>{d.filename} · {(d.size / 1024).toFixed(1)} KB</p>
        </div>
        {/\.(?:pdf|docx|txt)$/i.test(d.filename) && (
          <button type="button" className="text-button" onClick={() => setReadingId(d.id)}>Browse text</button>
        )}
        <a href={`/api/documents/${d.id}`} target="_blank" rel="noreferrer">Download</a>
        <button type="button" disabled={!!file || !!title} className="text-button" onClick={() => {
          setReplaceId(d.id);
          setCourseId(d.courseId);
          setTitle(d.title);
          dirty(true);
        }}>Rename / replace</button>
        <button type="button" className="text-button danger" onClick={() => {
          if (window.confirm(`Remove ${d.title}? Assessments will remain.`)) {
            void save(() => services.removeDocument({ id: d.id })).catch(() => {});
          }
        }}>Remove</button>
      </div>
    ))}

    <details className="workspace-disclosure" open={Boolean(replaceId) || undefined}>
      <summary>{replaceId ? 'Rename or replace document' : 'Upload a course document'}</summary>
      <form id="library-draft" className="edit-form" onChange={() => dirty(true)} onSubmit={async e => {
        e.preventDefault();
        const form = e.currentTarget;
        try {
          await save(async () => {
            if (file && file.size > 10 * 1024 * 1024) throw new Error('Choose a file under 10 MB.');
            const base64 = file ? await new Promise<string>((resolve, reject) => {
              const r = new FileReader();
              r.onload = () => resolve(String(r.result).split(',')[1]);
              r.onerror = reject;
              r.readAsDataURL(file);
            }) : undefined;
            await services.saveDocument({ id: replaceId, courseId, title, filename: file?.name, base64 });
          });
          dirty(false);
          form.reset();
          setFile(null);
          setTitle('');
          setReplaceId(undefined);
          setCourseId(forCourse);
        } catch {}
      }}>
        <label>Document name<input required maxLength={150} value={title} onChange={e => setTitle(e.target.value)}/></label>
        {replaceId && (
          <label>Course
            <select value={courseId} onChange={e => setCourseId(e.target.value)}>
              {s.courses.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </label>
        )}
        <label
          className={`dropzone ${drag ? 'dragging' : ''}`}
          onDragOver={e => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={e => { e.preventDefault(); setDrag(false); choose(e.dataTransfer.files[0]); }}
        >
          <strong>{file ? file.name : 'Drop your document here'}</strong>
          <span>{file ? `${(file.size / 1024).toFixed(1)} KB` : 'or browse files · up to 10 MB'}</span>
          <input aria-label="Choose course document" type="file" onChange={e => choose(e.target.files?.[0])}/>
        </label>
        <div className="form-actions">
          <button>{replaceId ? 'Save document changes' : 'Upload document'}</button>
          {replaceId && <button type="button" className="secondary" onClick={() => {
            setReplaceId(undefined); setFile(null); setTitle(''); dirty(false);
          }}>Cancel</button>}
        </div>
      </form>
    </details>
  </>;
}

export function SetupUpload({ onImported, onAddManual, onBack, ...editor }: EditorProps & {
  onImported: (id: string) => void;
  onAddManual?: () => void;
  onBack?: () => void;
}) {
  return <OnboardingFlow
    editor={editor}
    mode="import"
    onComplete={ids => onImported(ids[0] || '')}
    onAddManual={onAddManual ?? (() => onImported(''))}
    onSkip={onBack ?? (() => onImported(''))}
  />;
}

export function SemesterDetails({ s, save }: EditorProps) {
  return <details className="workspace-disclosure">
    <summary>Edit current semester ({s.semester.label})</summary>
    <form key={JSON.stringify(s.semester)} onSubmit={async event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const input = { label: String(form.get('label')), start: String(form.get('start')), end: String(form.get('end')) };
      if ((input.start !== s.semester.start || input.end !== s.semester.end) &&
        !window.confirm('Change semester dates to ' + input.start + ' through ' + input.end + '? Existing academic records must stay within the semester.')) return;
      try { await save(() => services.updateSemester(input), 'Semester updated.'); } catch {}
    }}>
      <label>Semester name<input name="label" maxLength={80} defaultValue={s.semester.label} required/></label>
      <div className="form-grid">
        <label>First day<input name="start" type="date" defaultValue={s.semester.start} required/></label>
        <label>Last day<input name="end" type="date" defaultValue={s.semester.end} required/></label>
      </div>
      <button>Save semester details</button>
    </form>
  </details>;
}
