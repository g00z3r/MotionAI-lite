import { WorkspaceDateField } from './WorkspaceDateField';
import { useState, type FormEvent } from 'react';
import type { Availability, Commitment, EventCategory, ScheduleChangeProposal, StudentContext, StudyPlanRequest, StudySession } from '../../../shared/types';
import { studyCapacity, subtract } from '../../../shared/studyCapacity';
import { localParts } from '../../../shared/calendarTime';
import { calendarDay, eventLabels } from '../../../shared/academicCalendar';
import { autoSchedulingEnabled, defaultStudyPlanning, todaySuggestionsEnabled } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save } from './CommandCentre';
import type { EventStart, StudyBlockStart } from './Planner';
import { localTime, ProposalReview } from './ProposalReview';
import { clockValue, dateInput, monthDay, timestamp } from './workspaceDates';

function localInput(date: string, minute: number) {
  return minute < 1440 ? date + 'T' + clockValue(minute) : calendarDay(date, 1) + 'T00:00';
}

export function CommitmentActions({ s, save, busy, timeOff, review, close, start }: {
  s: StudentContext; save: Save; busy: boolean; timeOff: boolean; review: () => void; close:()=>void; start?: EventStart;
}) {
  const [selected, setSelected] = useState(s.commitments.find(item => item.id === start?.commitmentId));
  const zone = s.profile.timezone;
  const min = s.today;
  const commitments = s.commitments.filter(item => (item.category === 'timeOff') === timeOff)
    .slice().sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  function edit(item?: Commitment) { setSelected(item); }
  function remove(id: string) {
    void save(() => services.previewCommitmentChange({ kind: 'remove', id }), 'Removal ready to review.').then(review).catch(() => {});
  }
  return <div className="workflow">
    <CommitmentForm key={selected?.id || 'new'} s={s} save={save} busy={busy}
      timeOff={timeOff} review={review} close={close} start={start} selected={selected}/>
    {selected ? <div className="form-actions">
      <button className="text-button danger" disabled={busy} onClick={() => remove(selected.id)}>Review removal</button>
      {!start?.commitmentId && <button className="text-button" disabled={busy} onClick={() => edit()}>Add another event</button>}
    </div> : (timeOff || !start) && commitments.length > 0 && <details className="existing-events">
      <summary>{timeOff ? 'Booked time off' : 'Edit an existing event'}</summary>
      {commitments.map(item => <div className="session" key={item.id}>
        <div><strong>{item.title}</strong><p>{eventLabels[item.category || 'personal']} · {item.allDay
          ? monthDay(localParts(Date.parse(item.start), zone).date) + ' · All day'
          : localTime(item.start, zone)}{item.seriesId && ' · Repeats'}</p></div>
        {localParts(Date.parse(item.start), zone).date >= min && <button className="secondary" disabled={busy} onClick={() => edit(item)}>Edit</button>}
      </div>)}
    </details>}
  </div>;
}

function CommitmentForm({ s, save, busy, timeOff, review, close, start, selected }: {
  s: StudentContext; save: Save; busy: boolean; timeOff: boolean; review: () => void; close:()=>void; start?: EventStart; selected?: Commitment;
}) {
  const [wholeDays, setWholeDays] = useState(selected?.allDay ?? timeOff);
  const [category, setCategory] = useState<EventCategory>(selected?.category || start?.category || 'personal');
  const [recurring, setRecurring] = useState(!!start?.repeat);
  const [workAhead, setWorkAhead] = useState(false);
  const zone = s.profile.timezone;
  const min = s.today;
  const initialDate = start?.date && start.date >= min ? start.date : min;
  const defaultRepeatUntil = initialDate <= s.semester.end ? s.semester.end : calendarDay(initialDate, 56);
  const initialMinute = start?.minute ?? 17 * 60;
  const initialStart = selected ? dateInput(selected.start, zone) : localInput(initialDate, initialMinute);
  const initialEnd = start?.endMinute !== undefined && (!selected || start.commitmentId === selected.id)
    ? localInput(initialDate, start.endMinute) : selected ? dateInput(selected.end, zone) : localInput(initialDate, initialMinute + 60);
  const [from, setFrom] = useState(initialStart);
  const [until, setUntil] = useState(initialEnd);
  const [firstDay, setFirstDay] = useState(initialStart.slice(0, 10));
  const [lastDay, setLastDay] = useState(selected ? localParts(Date.parse(selected.end) - 1, zone).date : initialDate);
  const movable = timeOff ? s.sessions.filter(item => item.date >= s.today && item.status === 'planned') : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const addAnother = submitter instanceof HTMLButtonElement && submitter.value==='another';
    try {
      let applied = false;
      await save(async () => {
        const values = {
          title: String(form.get('title')),
          start: selected && !selected.allDay && !wholeDays && from === initialStart
            ? selected.start : timestamp(wholeDays ? firstDay + 'T00:00' : from, zone),
          end: selected && !selected.allDay && !wholeDays && until === dateInput(selected.end, zone)
            ? selected.end : timestamp(wholeDays ? calendarDay(lastDay, 1) + 'T00:00' : until, zone),
          category: timeOff ? 'timeOff' as const : category,
          allDay: wholeDays
        };
        if (Date.parse(values.end) <= Date.parse(values.start)) throw new Error('Choose an end time after the start time.');
        const result = await services.previewCommitmentChange(selected ? { kind: 'edit', id: selected.id, applyIfUnchanged:!timeOff, ...values } :
        { kind: 'add', timeOff, applyIfUnchanged:!timeOff, ...values,
          ...(!timeOff && recurring ? { recurrence: { until: String(form.get('until')), intervalWeeks: Number(form.get('interval')) } } : {}),
          ...(timeOff && workAhead ? { workAhead: {
            sessionId: String(form.get('ahead-session')), start: timestamp(String(form.get('ahead-start')), zone)
          } } : {})
        });
        applied = result.status==='applied';
      }, ()=>applied?'Calendar updated.':'Changes ready to review.');
      if (!applied) { review(); return; }
      if (addAnother) {
        setFrom(calendarDay(from.slice(0,10),1)+from.slice(10));
        setUntil(calendarDay(until.slice(0,10),1)+until.slice(10));
      } else close();
    } catch {}
  }
  return <form onSubmit={submit}>
    {timeOff && !selected && <p>Time off blocks study. Your classes and deadlines stay where they are.</p>}
    {selected?.seriesId && <p><strong>Repeat scope</strong> · This event on {monthDay(initialStart.slice(0, 10))} only</p>}
    <label>{timeOff ? 'Label' : 'Event name'}<input name="title" data-initial-focus required maxLength={200} defaultValue={selected?.title || start?.title || (timeOff ? 'Time off' : category==='work'?'Work shift':'')}/></label>
    <div className="form-grid">
      {wholeDays ? <>
        <label>First day<WorkspaceDateField name="start" type="date" required min={min} value={firstDay} onChange={event => {
          const value = event.target.value;
          setFirstDay(value);
          if (value > lastDay) setLastDay(value);
        }}/></label>
        <label>Last day<WorkspaceDateField name="end" type="date" required min={firstDay || min} value={lastDay} onChange={event => setLastDay(event.target.value)}/></label>
      </> : <>
        <label>Starts<WorkspaceDateField name="start" type="datetime-local" required min={min + 'T00:00'} value={from} onChange={event => {
          const value = event.target.value;
          setFrom(value);
          if (value && value >= until) {
            const hour = Number(value.slice(11, 13)), minute = Number(value.slice(14, 16));
            setUntil(localInput(value.slice(0, 10), (hour + 1) * 60 + minute));
          }
        }}/></label>
        <label>Ends<WorkspaceDateField name="end" type="datetime-local" required value={until}
          onChange={event => setUntil(event.target.value)}/></label>
      </>}
    </div>
    <details className="event-options" open={recurring || undefined}>
      <summary>Event options</summary>
      {!timeOff && <label>Type<select value={category} onChange={event => setCategory(event.target.value as EventCategory)}>
        <option value="personal">Personal event</option><option value="work">Work shift</option><option value="appointment">Appointment</option>
      </select></label>}
      <label><input type="checkbox" checked={wholeDays} onChange={event => setWholeDays(event.target.checked)}/> All day</label>
      {!timeOff && !selected && <><label><input type="checkbox" checked={recurring} onChange={event => setRecurring(event.target.checked)}/> Repeat weekly</label>
      {recurring && <div className="form-grid"><label>Weeks between events<input name="interval" type="number" min={1} max={16} defaultValue={1} required/></label>
        <label>Repeat through<WorkspaceDateField name="until" type="date" min={(wholeDays ? firstDay : from.slice(0, 10)) || min} defaultValue={defaultRepeatUntil} required/></label></div>}
      </>}
    </details>
    {timeOff && !selected && movable.length > 0 && <details><summary>Work ahead before time off</summary>
      <label><input type="checkbox" checked={workAhead} onChange={event => setWorkAhead(event.target.checked)}/> Move one affected session earlier</label>
      {workAhead && <div className="form-grid">
        <label>Affected session<select name="ahead-session" required defaultValue=""><option value="">Choose a session</option>
          {movable.map(item => <option key={item.id} value={item.id}>{monthDay(item.date)} · {s.courses.find(c => c.id === item.courseId)?.code} {item.title}</option>)}
        </select></label>
        <label>Earlier start<WorkspaceDateField name="ahead-start" type="datetime-local" required min={min + 'T00:00'}/></label>
      </div>}
    </details>}
    <div className="form-actions"><button disabled={busy}>{busy ? 'Checking calendar…' : timeOff?'Review time off':category==='work'?'Save shift':'Save event'}</button>
      {category==='work'&&!timeOff&&!selected&&!recurring&&!wholeDays&&
        <button className="secondary" value="another" disabled={busy}>Save and add another shift</button>}
    </div>
  </form>;
}

const moveInput = (s: StudentContext, session: StudySession, destination: string) => {
  const start = timestamp(destination, s.profile.timezone);
  const end = new Date(Date.parse(start) + session.durationMinutes * 60_000).toISOString();
  return { reason: 'Move ' + session.title, intent: { moves: [{ sessionId: session.id, start, end }] } };
};

export function MoveStudyForm({ s, save, busy, review, close, id, destination }: {
  s: StudentContext; save: Save; busy: boolean; review: () => void; close: () => void; id: string; destination?: string;
}) {
  const session = s.sessions.find(item => item.id === id && item.status === 'planned' && item.date >= s.today);
  if (!session) return <p>This session can no longer be moved.</p>;
  const zone = s.profile.timezone;
  const booked = s.sessions.filter(item=>item.mode==='timed'&&item.status!=='missed'&&item.date===session.date);
  const windows = session.mode==='flexible' ? booked.reduce((slots,item)=>item.mode==='timed'
    ? subtract(slots,Date.parse(item.start),Date.parse(item.end)) : slots,studyCapacity(s,session.date).slots) : [];
  const firstFit = windows.find(slot=>slot.end-slot.start>=session.durationMinutes*60_000);
  const start = session.mode === 'timed' ? dateInput(session.start,zone) : firstFit
    ? dateInput(new Date(firstFit.start).toISOString(),zone) : '';
  return <form onSubmit={event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = String(form.get('destination'));
    const minutes = Number(form.get('duration')) || session.durationMinutes;
    if (session.mode === 'timed') {
      const prev = { ...session };
      const startIso = timestamp(input, zone);
      const endIso = new Date(Date.parse(startIso) + minutes * 60_000).toISOString();
      const targetDate = input.slice(0, 10);
      void save(
        () => services.updateStudyBlock({ sessionId: session.id, date: targetDate, start: startIso, end: endIso }),
        'Study block updated.',
        {
          run: async () => {
            await services.updateStudyBlock({ sessionId: prev.id, date: prev.date, start: prev.start, end: prev.end });
          }
        }
      ).then(close).catch(() => {});
      return;
    }
    void save(() => services.previewScheduleChanges({...moveInput(s,session,input), applyIfSimple: true}))
      .then(result => result.status === 'applied' ? close() : review()).catch(() => {});
  }}>
    <div className="form-context"><strong>{[s.courses.find(course => course.id === session.courseId)?.code, session.title].filter(Boolean).join(' · ')}</strong>
      <p>{session.mode === 'timed' ? localTime(session.start, s.profile.timezone) : monthDay(session.date) + ' · Flexible'} · {session.durationMinutes} min</p></div>
    <div className="form-grid">
      <label>{session.mode === 'flexible' ? 'Reserve time starting at' : 'New start'}<WorkspaceDateField name="destination" type="datetime-local" required min={s.today + 'T00:00'}
        defaultValue={destination || start}/></label>
      {session.mode === 'timed' && (
        <label>Duration (minutes)<input name="duration" type="number" min={15} max={360} step={5} defaultValue={session.durationMinutes} required/></label>
      )}
    </div>
    <button disabled={busy}>{busy ? 'Saving…' : session.mode === 'flexible' ? 'Reserve time' : 'Save changes'}</button>
  </form>;
}

export function StudyBlockForm({ s, save, busy, close, start }: {
  s: StudentContext; save: Save; busy: boolean; close: () => void; start?: StudyBlockStart;
}) {
  const zone = s.profile.timezone;
  const min = s.today;
  const initialDate = start?.date && start.date >= min ? start.date : min;
  const startMin = start?.minute ?? 14 * 60;
  const endMin = start?.endMinute ?? Math.min(1440, startMin + (start?.minutes ?? 60));
  const prefilledCourse = start?.courseId && s.courses.some(c => c.id === start.courseId) ? start.courseId : undefined;
  const [blockKind, setBlockKind] = useState<'general' | 'dedicated'>(prefilledCourse ? 'dedicated' : 'general');
  const [courseId, setCourseId] = useState(prefilledCourse || s.courses[0]?.id || '');
  const [assessmentId, setAssessmentId] = useState(prefilledCourse && start?.assessmentId ? start.assessmentId : '');
  const [date, setDate] = useState(initialDate);
  const [fromTime, setFromTime] = useState(clockValue(startMin));
  const [toTime, setToTime] = useState(endMin >= 1440 ? '23:45' : clockValue(endMin));
  const [title, setTitle] = useState(start?.title ?? '');
  const [recurring, setRecurring] = useState(false);
  const [until, setUntil] = useState(initialDate <= s.semester.end ? s.semester.end : calendarDay(initialDate, 56));
  const [intervalWeeks, setIntervalWeeks] = useState(1);

  const courseAssessments = s.assessments
    .filter(a => a.courseId === courseId && a.gradePercent === null && a.dueDate >= date)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const startIso = timestamp(date + 'T' + fromTime, zone);
      const endIso = timestamp(date + 'T' + toTime, zone);
      if (Date.parse(endIso) <= Date.parse(startIso)) {
        throw new Error('Choose an end time after the start time.');
      }
      await save(
        () => services.createStudyBlock({
          date,
          start: startIso,
          end: endIso,
          blockKind,
          ...(blockKind === 'dedicated' && courseId ? { courseId } : {}),
          ...(blockKind === 'dedicated' && assessmentId ? { assessmentId } : {}),
          ...(title.trim() ? { title: title.trim() } : {}),
          ...(recurring ? { recurrence: { until, intervalWeeks } } : {})
        }),
        recurring ? 'Recurring study blocks added.' : 'Study block added.'
      );
      close();
    } catch {}
  }

  return (
    <form className="workflow" onSubmit={submit}>
      <fieldset>
        <legend>Block type</legend>
        <div className="mode-choices">
          <label className="mode-choice">
            <input type="radio" name="block-kind" value="general" checked={blockKind === 'general'} onChange={() => setBlockKind('general')} />
            <strong>General study time</strong>
            <small>Reserve time without locking a course. Motion recommends tasks that fit inside.</small>
          </label>
          <label className="mode-choice">
            <input type="radio" name="block-kind" value="dedicated" checked={blockKind === 'dedicated'} onChange={() => setBlockKind('dedicated')} disabled={!s.courses.length} />
            <strong>Dedicated study block</strong>
            <small>Assign this time directly to a specific course, assignment, or exam.</small>
          </label>
        </div>
      </fieldset>

      {blockKind === 'dedicated' && s.courses.length > 0 && (
        <div className="form-grid">
          <label>
            Course
            <select value={courseId} onChange={e => { setCourseId(e.target.value); setAssessmentId(''); }} required>
              {s.courses.map(c => (
                <option key={c.id} value={c.id}>{c.code} · {c.name}</option>
              ))}
            </select>
          </label>
          <label>
            Assessment (optional)
            <select value={assessmentId} onChange={e => setAssessmentId(e.target.value)}>
              <option value="">General course study</option>
              {courseAssessments.map(a => (
                <option key={a.id} value={a.id}>{a.title} ({monthDay(a.dueDate)})</option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="form-grid">
        <label>
          Date
          <WorkspaceDateField type="date" required min={min} value={date} onChange={e => setDate(e.target.value)} />
        </label>
        <label>
          Starts
          <WorkspaceDateField type="time" required value={fromTime} onChange={e => setFromTime(e.target.value)} />
        </label>
        <label>
          Ends
          <WorkspaceDateField type="time" required value={toTime} onChange={e => setToTime(e.target.value)} />
        </label>
      </div>

      <label>
        Label (optional)
        <input maxLength={150} value={title} onChange={e => setTitle(e.target.value)} placeholder={blockKind === 'general' ? 'Study time' : 'e.g. Calculus study'} />
      </label>

      <label>
        <input type="checkbox" checked={recurring} onChange={e => setRecurring(e.target.checked)} /> Repeat weekly
      </label>
      {recurring && (
        <div className="form-grid">
          <label>
            Every N weeks
            <input type="number" min={1} max={8} value={intervalWeeks} onChange={e => setIntervalWeeks(Number(e.target.value) || 1)} />
          </label>
          <label>
            Repeat through
            <WorkspaceDateField type="date" min={date} value={until} onChange={e => setUntil(e.target.value)} required />
          </label>
        </div>
      )}

      <div className="form-actions">
        <button disabled={busy}>{busy ? 'Saving…' : recurring ? 'Add recurring study blocks' : 'Add study block'}</button>
        <button type="button" className="secondary" onClick={close}>Cancel</button>
      </div>
    </form>
  );
}

const starterWindows = (preset: 'afternoons' | 'evenings' | 'mornings'): Availability[] => {
  const [startTime, endTime] = preset === 'mornings' ? ['09:00', '12:00']
    : preset === 'afternoons' ? ['14:00', '17:00'] : ['18:00', '21:00'];
  return [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime, endTime }));
};

export function PlanActions({ s, save, busy, review, close, openSettings, dayOffOnly }: {
  s: StudentContext; save: Save; busy: boolean; review: () => void; close: () => void; openSettings?: () => void; dayOffOnly?: boolean;
}) {
  const [simulation, setSimulation] = useState<ScheduleChangeProposal>();
  const [planPreview, setPlanPreview] = useState<ScheduleChangeProposal>();
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState('');
  const [autoSchedule, setAutoSchedule] = useState(autoSchedulingEnabled(s.profile.studyPlanning));
  const [showTodaySuggestions, setShowTodaySuggestions] = useState(todaySuggestionsEnabled(s.profile.studyPlanning));
  const [quickHours, setQuickHours] = useState<'none' | 'afternoons' | 'evenings' | 'mornings'>(
    s.availability.length ? 'none' : 'evenings'
  );
  const occupied = busy || simulating;
  const isFirstPlan = s.sessions.length === 0;

  async function request(input: Parameters<typeof services.previewScheduleChanges>[0], simulate: boolean) {
    setSimulation(undefined);
    setError('');
    if (simulate) {
      setSimulating(true);
      try { setSimulation(await services.simulateScheduleChanges(input)); }
      finally { setSimulating(false); }
      return;
    }
    await save(() => services.previewScheduleChanges(input), 'Study plan ready to review.');
    review();
  }
  const sessions = s.sessions.filter(session => session.status === 'planned' && session.date >= s.today)
    .sort((a, b) => a.date.localeCompare(b.date));

  async function previewPlan(input: StudyPlanRequest) {
    setError('');
    setSimulating(true);
    try {
      setPlanPreview(await services.previewStudyPlan(input));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally { setSimulating(false); }
  }

  function previewInitialPlan() {
    const availability = !s.availability.length && quickHours !== 'none' ? starterWindows(quickHours) : s.availability;
    return previewPlan({ reason: 'Plan your next two weeks of study', preferences: {
      planning: {
        ...(s.profile.studyPlanning ?? defaultStudyPlanning), mode: autoSchedule ? 'timed' : 'on-request',
        unscheduledSuggestions: showTodaySuggestions,
        ...(availability.length ? { availabilityConfirmed: true } : {})
      },
      availability
    } });
  }

  if (planPreview) return <div className="workflow">
    <ProposalReview proposal={planPreview} s={s} busy={occupied}
      approve={() => void save(() => services.applyScheduleChanges({ proposalId: planPreview.id, approved: true }),
        planPreview.studyPlan?.dayOff ? 'Day off and study changes saved.' : 'Study plan saved.').then(close).catch(() => {})}
      discard={() => { setPlanPreview(undefined); setError(''); }}
      refresh={() => void previewPlan(planPreview.studyPlan!)}/>
    {error && <p role="alert">{error}</p>}
  </div>;

  if (dayOffOnly) {
    const start = s.today < s.semester.start ? s.semester.start : s.today;
    const through = calendarDay(s.today, 13);
    const end = through < s.semester.end ? through : s.semester.end;
    const tomorrow = calendarDay(s.today, 1);
    if (start > end) return <p>Choose a day within two weeks of an active semester.</p>;
    return <form className="edit-form" onSubmit={event => {
      event.preventDefault();
      const dayOff = String(new FormData(event.currentTarget).get('dayOff'));
      void previewPlan({ reason: 'Keep ' + monthDay(dayOff) + ' free of suggested study', dayOff });
    }}>
      <p>See where unfinished study can move before you protect the day. Classes, work, and study you reserved stay on your calendar.</p>
      <label>Day off<WorkspaceDateField type="date" name="dayOff" required min={start} max={end}
        defaultValue={tomorrow >= start && tomorrow <= end ? tomorrow : start}/></label>
      <button disabled={occupied}>{simulating ? 'Checking available time…' : 'Review day off'}</button>
      {error && <p role="alert">{error}</p>}
    </form>;
  }

  if (isFirstPlan) {
    return <div className="workflow">
      <p>Choose when you want to study. Then review the suggested sessions and any work that needs more time.</p>
      <div className="planning-toggles">
        <label className="planning-toggle-card">
          <input type="checkbox" checked={autoSchedule} onChange={e => setAutoSchedule(e.target.checked)} />
          <span>
            <strong>Keep updating study recommendations automatically</strong>
            <small>Adjusts tentative recommendations when deadlines or commitments change. Confirmed blocks stay put.</small>
          </span>
        </label>
        <label className="planning-toggle-card">
          <input type="checkbox" checked={showTodaySuggestions} onChange={e => setShowTodaySuggestions(e.target.checked)} />
          <span>
            <strong>Also show unscheduled recommendations in Today</strong>
            <small>Displays extra recommended tasks in Today without reserving extra calendar slots.</small>
          </span>
        </label>
      </div>
      {!s.availability.length && (
        <fieldset>
          <legend>Study hours for this preview</legend>
          <p className="quiet">You haven&apos;t set weekly study hours yet. Pick a starting window or set custom hours in Settings.</p>
          <div className="form-grid">
            <label>Starting study hours
              <select value={quickHours} onChange={e => setQuickHours(e.target.value as typeof quickHours)}>
                <option value="evenings">Weekday evenings (6–9 PM)</option>
                <option value="afternoons">Weekday afternoons (2–5 PM)</option>
                <option value="mornings">Weekday mornings (9 AM–12 PM)</option>
                <option value="none">Use only gaps between classes</option>
              </select>
            </label>
          </div>
        </fieldset>
      )}
      <div className="form-actions">
        <button disabled={occupied || !s.courses.length} onClick={() => void previewInitialPlan()}>
          {occupied ? 'Preparing preview…' : 'Preview study plan'}
        </button>
        {openSettings && <button type="button" className="secondary" onClick={openSettings}>Customize hours in Settings</button>}
      </div>
      {error && <p role="alert">{error}</p>}
    </div>;
  }

  return <div className="workflow">
    <p>See what would move, what would come off the calendar, and what needs more time in the next two weeks.</p>
    <div className="form-actions">
      <button disabled={occupied || !s.courses.length} onClick={() => void previewPlan({ reason: 'Plan your next two weeks of study' })}>
        {simulating ? 'Preparing preview…' : 'Review the next two weeks'}
      </button>
    </div>
    <details><summary>Move a session or work ahead</summary>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const session = sessions.find(item => item.id === form.get('session'));
        if (!session) return;
        const simulate = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'simulate';
        try { await request(moveInput(s, session, String(form.get('destination'))), simulate); }
        catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}>
        <div className="form-grid">
          <label>Session<select name="session" required defaultValue=""><option value="">Choose a session</option>
            {sessions.map(item => <option key={item.id} value={item.id}>{monthDay(item.date)} · {s.courses.find(c => c.id === item.courseId)?.code} {item.title} · {item.durationMinutes} min</option>)}
          </select></label>
          <label>New start<WorkspaceDateField name="destination" type="datetime-local" required min={s.today + 'T00:00'} max={s.semester.end + 'T23:59'}/></label>
        </div>
        <div className="form-actions">
          <button disabled={occupied || !sessions.length}>Review move</button>
          <button value="simulate" className="secondary" disabled={occupied || !sessions.length}>Run what-if</button>
        </div>
      </form>
    </details>
    <details><summary>Postpone study</summary>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const course = s.courses.find(item => item.id === form.get('course'));
        const date = String(form.get('resume'));
        const dates = [];
        for (let day = s.today; day < date && dates.length < 100; day = calendarDay(day, 1)) dates.push(day);
        if (!dates.length || calendarDay(dates.at(-1)!, 1) !== date) {
          setError('Choose a date within the next 100 days.');
          return;
        }
        const intent = course ? { excludeCourseDates: dates.map(day => ({ courseId: course.id, date: day })) } : { excludeDates: dates };
        try { await request({ reason: 'Resume ' + (course?.code || 'all') + ' study on ' + monthDay(date), intent },
          (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'simulate'); }
        catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
      }}>
        <div className="form-grid">
          <label>Course<select name="course"><option value="">All courses</option>
            {s.courses.map(course => <option key={course.id} value={course.id}>{course.code}</option>)}
          </select></label>
          <label>Resume on<WorkspaceDateField name="resume" type="date" required min={calendarDay(s.today, 1)} max={s.semester.end}/></label>
        </div>
        <div className="form-actions">
          <button disabled={occupied || !s.courses.length || s.today >= s.semester.end}>Review postponement</button>
          <button value="simulate" className="secondary" disabled={occupied || !s.courses.length || s.today >= s.semester.end}>Run what-if</button>
        </div>
      </form>
    </details>
    {simulating && <p role="status">Calculating what-if plan…</p>}
    {error && <p role="alert">{error}</p>}
    {simulation && <ProposalReview proposal={simulation} s={s} busy={busy}/>}
  </div>;
}
