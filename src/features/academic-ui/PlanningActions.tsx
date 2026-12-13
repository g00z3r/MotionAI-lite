import { useState, type FormEvent } from 'react';
import type { Commitment, EventCategory, ScheduleChangeProposal, StudentContext } from '../../../shared/types';
import { instant, localParts } from '../../../shared/calendarTime';
import { eventLabels } from '../../../shared/academicCalendar';
import { services } from '../../api';
import { localTime, ProposalReview } from './ProposalReview';

type Save = (work: () => Promise<unknown>) => Promise<void>;

function timestamp(value: string, timezone: string) {
  const [date, clock] = value.split('T');
  const [hour, minute] = clock.split(':').map(Number);
  return new Date(instant(date, hour * 60 + minute, timezone)).toISOString();
}

function dateInput(value: string, timezone: string) {
  const { date, minutes } = localParts(Date.parse(value), timezone);
  return date + 'T' + String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
}

function nextDate(date: string) {
  const day = new Date(date + 'T12:00Z');
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

export function CommitmentActions({ s, save, busy, timeOff, review, preferredDate, initialCategory, repeatInitially }: {
  s: StudentContext; save: Save; busy: boolean; timeOff: boolean; review: () => void; preferredDate?:string;initialCategory?:EventCategory;repeatInitially?:boolean;
}) {
  const [selected, setSelected] = useState<Commitment>();
  const [wholeDays, setWholeDays] = useState(timeOff);
  const [category,setCategory]=useState<EventCategory>(initialCategory||'personal');
  const [recurring,setRecurring]=useState(!!repeatInitially);
  const [workAhead, setWorkAhead] = useState(false);
  const zone = s.profile.timezone;
  const movable = s.sessions.filter(item => item.date >= s.today && item.status === 'planned');
  const commitments = s.commitments.filter(item=>item.category==='timeOff'?timeOff:!timeOff).slice().sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const min = s.today > s.semester.start ? s.today : s.semester.start;
  const initialDate=preferredDate&&preferredDate>=min&&preferredDate<=s.semester.end?preferredDate:min;
  const build = (form: FormData) => {
    const start = String(form.get('start')), end = String(form.get('end'));
    const datesOnly = wholeDays;
    const values = {
      title: String(form.get('title')),
      category:timeOff?'timeOff' as const:category,allDay:datesOnly,
      start: timestamp(datesOnly ? start + 'T00:00' : start, zone),
      end: timestamp(datesOnly ? nextDate(end) + 'T00:00' : end, zone)
    };
    if (selected) return { kind: 'edit' as const, id: selected.id, ...values };
    return {
      kind: 'add' as const, timeOff, ...values,
      ...(!timeOff&&recurring?{recurrence:{until:String(form.get('until')),intervalWeeks:Number(form.get('interval'))}}:{}),
      ...(timeOff && workAhead ? { workAhead: {
        sessionId: String(form.get('ahead-session')), start: timestamp(String(form.get('ahead-start')), zone)
      } } : {})
    };
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await save(() => services.previewCommitmentChange(build(form)));
      review();
    } catch {}
  }
  async function remove(id: string) {
    try {
      await save(() => services.previewCommitmentChange({ kind: 'remove', id }));
      review();
    } catch {}
  }
  return <section className="card workflow">
    <h3>{timeOff ? 'Book time off' : 'Add an event'}</h3>
    {timeOff && <p>Choose a period to protect from study. Existing classes, assessments and commitments stay in place. The preview shows what can move and how much study time remains unplaced.</p>}
    <form key={selected?.id||'new'} onSubmit={submit}>
      <label>{timeOff ? 'Label' : 'Commitment name'}<input name="title" required maxLength={200} defaultValue={selected?.title || (timeOff ? 'Time off' : '')}/></label>
      {!timeOff&&<label>Event category<select value={category} onChange={e=>setCategory(e.target.value as EventCategory)}><option value="personal">Personal commitment</option><option value="work">Work shift</option><option value="appointment">Appointment</option></select></label>}
      <label><input type="checkbox" checked={wholeDays} onChange={e => setWholeDays(e.target.checked)}/> All day</label>
      <div className="form-grid">
        {wholeDays ? <>
          <label>First day<input name="start" type="date" required min={min} max={s.semester.end} defaultValue={selected?localParts(Date.parse(selected.start),zone).date:initialDate}/></label>
          <label>Last day, inclusive<input name="end" type="date" required min={min} max={s.semester.end} defaultValue={selected?localParts(Date.parse(selected.end)-1,zone).date:initialDate}/></label>
        </> : <>
          <label>Start<input name="start" type="datetime-local" required min={min + 'T00:00'} defaultValue={selected ? dateInput(selected.start, zone) : initialDate + 'T17:00'}/></label>
          <label>End<input name="end" type="datetime-local" required defaultValue={selected ? dateInput(selected.end, zone) : initialDate + 'T18:00'}/></label>
        </>}
      </div>
      {!timeOff&&!selected&&<><label><input type="checkbox" checked={recurring} onChange={e=>setRecurring(e.target.checked)}/> Repeat weekly</label>
        {recurring&&<div className="form-grid"><label>Every (weeks)<input name="interval" type="number" min={1} max={16} defaultValue={1} required/></label>
        <label>Repeat through<input name="until" type="date" min={min} max={s.semester.end} defaultValue={s.semester.end} required/></label></div>}</>}
      {timeOff && movable.length > 0 && <>
        <label>Outstanding study<select value={workAhead ? 'ahead' : 'rebalance'} onChange={event => setWorkAhead(event.target.value === 'ahead')}>
          <option value="rebalance">Rebalance around time off</option>
          <option value="ahead">Move one affected session earlier, then rebalance</option>
        </select></label>
        {workAhead && <div className="form-grid">
          <label>Affected session<select name="ahead-session" required defaultValue=""><option value="">Choose a session</option>
            {movable.map(item => <option key={item.id} value={item.id}>
              {item.date} · {s.courses.find(c => c.id === item.courseId)?.code} {item.title} · {item.durationMinutes} min
            </option>)}
          </select></label>
          <label>Earlier start<input name="ahead-start" type="datetime-local" required min={min + 'T00:00'}/></label>
        </div>}
      </>}
      <p className="muted">Times use {zone}.</p>
      <button disabled={busy}>{selected ? 'Preview edit' : 'Preview changes'}</button>
      {selected && <button type="button" className="secondary" onClick={() => setSelected(undefined)}>Cancel edit</button>}
    </form>
    {<>
      <h3>{timeOff?'Booked time off':'Scheduled events'}</h3>
      {commitments.map(item => <div className="session" key={item.id}>
        <div><strong>{item.title}</strong><p>{eventLabels[item.category||'personal']} · {item.allDay?localParts(Date.parse(item.start),zone).date+' · All day':localTime(item.start, zone)+' to '+localTime(item.end, zone)}{item.seriesId?' · Repeating event':''}</p></div>
        {localParts(Date.parse(item.start), zone).date >= s.today && <>
          <button className="text-button" disabled={busy} onClick={() => {setSelected(item);setWholeDays(!!item.allDay);setCategory(item.category||'personal');}}>Edit</button>
          <button className="text-button" disabled={busy} onClick={() => void remove(item.id)}>Review removal</button>
        </>}
      </div>)}
    </>}
  </section>;
}

export function PlanActions({ s, save, busy, review }: { s: StudentContext; save: Save; busy: boolean; review: () => void }) {
  const [simulation, setSimulation] = useState<ScheduleChangeProposal>();
  const [simulating, setSimulating] = useState(false);
  const [error, setError] = useState('');
  const occupied = busy || simulating;
  async function request(input: Parameters<typeof services.previewScheduleChanges>[0], simulate: boolean) {
    setSimulation(undefined);
    if (simulate) {
      setSimulating(true);
      try { setSimulation(await services.simulateScheduleChanges(input)); }
      finally { setSimulating(false); }
      return;
    }
    await save(() => services.previewScheduleChanges(input));
    review();
  }
  const sessions = s.sessions.filter(session => session.status === 'planned' && session.date >= s.today)
    .sort((a, b) => a.date.localeCompare(b.date));
  async function replan(reason: string) {
    try {
      await request({ reason }, false);
    } catch {}
  }
  return <>
    <section className="card workflow">
      <h3>Study plan</h3>
      <div className="command-actions">
        <button disabled={occupied || !s.courses.length} onClick={() => void replan('Recalculate future study using goals, deadlines and available time')}>Preview refreshed plan</button>
        <button disabled={occupied || !s.logs.length} onClick={() => void replan('Recalculate catch-up using reported study and remaining capacity')}>Preview catch-up</button>
      </div>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const session = sessions.find(item => item.id === form.get('session'));
        if (!session) return;
        const raw = String(form.get('destination'));
        const simulate = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'simulate';
        setError('');
        try {
          const start = timestamp(raw, s.profile.timezone);
          const end = new Date(Date.parse(start) + session.durationMinutes * 60_000).toISOString();
          const input = { reason: 'Move ' + session.title + ' into a specific study slot',
              intent: { moves: [{ sessionId: session.id, start, end }] } };
          await request(input, simulate);
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      }}>
        <h4>Move a session or work ahead</h4>
        <p>Choose a planned session and a new time. Reporting extra minutes on completed study also credits future demand through the planner.</p>
        <div className="form-grid">
          <label>Session<select name="session" required defaultValue=""><option value="">Choose a session</option>
            {sessions.map(item => <option key={item.id} value={item.id}>{item.date} · {s.courses.find(c => c.id === item.courseId)?.code} {item.title} · {item.durationMinutes} min</option>)}
          </select></label>
          <label>New time<input name="destination" type="datetime-local" required min={s.today + 'T00:00'} max={s.semester.end + 'T23:59'}/></label>
        </div>
        <div className="command-actions">
          <button value="preview" disabled={occupied || !sessions.length}>Preview move</button>
          <button value="simulate" className="secondary" disabled={occupied || !sessions.length}>Run what-if</button>
        </div>
      </form>
      <form onSubmit={async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const courseId = String(form.get('course'));
        const date = String(form.get('resume'));
        const dates = [];
        for (let day = s.today; day < date && dates.length < 100; day = nextDate(day)) dates.push(day);
        setError('');
        if (!dates.length || nextDate(dates.at(-1)!) !== date) {
          setError('Choose a date within the next 100 days.');
          return;
        }
        const course = s.courses.find(item => item.id === courseId);
        const intent = course ? { excludeCourseDates: dates.map(day => ({ courseId, date: day })) } : { excludeDates: dates };
        const reason = 'Resume ' + (course?.code || 'all') + ' study on ' + date + ' as capacity permits';
        try {
          await request({ reason, intent }, (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'simulate');
        } catch (failure) {
          setError(failure instanceof Error ? failure.message : String(failure));
        }
      }}>
        <h4>Postpone study</h4>
        <div className="form-grid">
          <label>Study to postpone<select name="course"><option value="">All courses</option>
            {s.courses.map(course => <option key={course.id} value={course.id}>{course.code}</option>)}
          </select></label>
          <label>Resume on<input name="resume" type="date" required min={nextDate(s.today)} max={s.semester.end}/></label>
        </div>
        <div className="command-actions">
          <button value="preview" disabled={occupied || !s.courses.length || s.today >= s.semester.end}>Preview postponement</button>
          <button value="simulate" className="secondary" disabled={occupied || !s.courses.length || s.today >= s.semester.end}>Simulate postponement</button>
        </div>
      </form>
      {simulating && <p role="status">Calculating what-if plan…</p>}
      {error && <p role="alert">{error}</p>}
    </section>
    {simulation && <ProposalReview proposal={simulation} s={s} busy={busy}/>}
  </>;
}
