import { useState } from 'react';
import { academicDeadlines, academicOccurrences, activityAt, calendarDay, calendarWeekday, isClassKind, seriesAt } from '../../../shared/academicCalendar';
import { localParts } from '../../../shared/calendarTime';
import type { AcademicOccurrence, StudentContext } from '../../../shared/types';
import { studyOutcomeLabels, studyPurpose } from '../../../shared/studyWorkload';
import { services } from '../../api';
import type { Save, Workflow } from './CommandCentre';
import type { CourseSelection } from './CourseWorkspace';
import type { CalendarEntry } from './calendarLayout';
import { entryTime } from './Planner';
import type { EventStart } from './Planner';
import { localTime } from './ProposalReview';
import { longDate } from './workspaceDates';

export function EventDetails({ s, entry, busy, save, close, workflow, editEvent, openCourse }: {
  s: StudentContext; entry: CalendarEntry; busy: boolean; save: Save; close: () => void;
  workflow: (workflow: Workflow) => void; editEvent: (start: EventStart) => void; openCourse: (selection: CourseSelection) => void;
}) {
  const [postpone, setPostpone] = useState(false);
  const [editing, setEditing] = useState(false);
  const course = s.courses.find(c => c.id === entry.courseId);
  const session = entry.type === 'study' ? s.sessions.find(item => item.id === entry.id) : undefined;
  const deadline = entry.type === 'deadline' ? academicDeadlines(s).find(item => item.id === entry.id) : undefined;
  const canPostpone = session?.mode === 'flexible' && session.status === 'planned' && session.date >= s.today && !!session.assessmentId;
  const assessed = deadline && s.assessments.find(item => item.id === deadline.id);
  const commitment = entry.type === 'personal' || entry.type === 'work' ? s.commitments.find(item => item.id === entry.id) : undefined;
  const occurrence = entry.type === 'class' || entry.type === 'opportunity'
    ? academicOccurrences(s, entry.date, entry.date).find(item => item.id === entry.id) : undefined;
  const log = session && s.logs.find(item => item.sessionId === session.id);
  const zone = s.profile.timezone;
  if (editing && occurrence) return <ClassEdit s={s} occurrence={occurrence} busy={busy} save={save} close={close} back={() => setEditing(false)}/>;
  return <div className="event-detail">
    <p className={'event-detail-kind entry-' + entry.type}>{entry.label}{course && ' · ' + course.code}</p>
    <dl className="detail-list">
      <div><dt>When</dt><dd>{deadline?.start && deadline.end && !entry.block
        ? localTime(deadline.start, zone) + ' to ' + localTime(deadline.end, zone)
        : longDate(entry.date) + ' · ' + entryTime(entry)}</dd></div>
      {commitment?.seriesId && <div><dt>Repeats</dt><dd>Weekly series</dd></div>}
      {commitment && !commitment.allDay && <div><dt>Full time</dt><dd>{localTime(commitment.start, zone)} to {localTime(commitment.end, zone)}</dd></div>}
      {occurrence?.location && <div><dt>Where</dt><dd>{occurrence.location}</dd></div>}
      {deadline && <div><dt>Weight</dt><dd>{deadline.weightPercent === null ? 'Unknown' : deadline.weightPercent + '%'}</dd></div>}
      {deadline?.gradePercent != null && <div><dt>Grade</dt><dd>{deadline.gradePercent}%</dd></div>}
      {deadline?.submission && <div><dt>Submission</dt><dd>{deadline.submission}</dd></div>}
      {session && <div><dt>Planned</dt><dd>{session.durationMinutes} min</dd></div>}
      {log && <div><dt>Result</dt><dd>{log.outcome ? studyOutcomeLabels[log.outcome] + ' · ' + log.actualMinutes + ' min'
        : log.status === 'missed' ? 'Missed' : log.actualMinutes + ' min studied'}</dd></div>}
    </dl>
    {session?.purpose&&<details className="workspace-disclosure"><summary>Study tip</summary><p>{studyPurpose[session.purpose].approach}</p>
      {session.durationMinutes>=45&&<p>Take a short break when you reach a stopping point.</p>}</details>}
    <div className="form-actions">
      {session?.status === 'planned' && session.date <= s.today && <button onClick={() => workflow({ view: 'log', id: session.id })}>Report study</button>}
      {session?.status === 'planned' && session.date >= s.today && <button className="secondary" onClick={() => workflow({ view: 'move', id: session.id })}>{session.mode === 'timed' ? 'Move session' : 'Reserve time'}</button>}
      {canPostpone && <button className="text-button" aria-expanded={postpone} onClick={() => setPostpone(!postpone)}>Choose a later day</button>}
      {deadline && <button className="secondary" onClick={()=>workflow({view:'workload',id:deadline.id})}>Review workload</button>}
      {assessed && <button onClick={() => workflow({ view: 'grades', id: assessed.id })}>{assessed.gradePercent === null ? 'Record grade' : 'Edit grade'}</button>}
      {commitment && localParts(Date.parse(commitment.start), zone).date >= s.today && <button
        onClick={() => editEvent({ date: entry.date, commitmentId: commitment.id, category: commitment.category })}>Edit event</button>}
      {occurrence && occurrence.date >= s.today && isClassKind(occurrence.kind) && <button onClick={() => setEditing(true)}>Edit class</button>}
      {occurrence?.optional && occurrence.date >= s.today && ['officeHours', 'help', 'review'].includes(occurrence.kind) &&
        <button disabled={busy} onClick={() => void save(() => services.attendAcademicOpportunity({
          activityId: occurrence.activityId, date: occurrence.date
        }), 'Added to calendar.').then(close).catch(() => {})}>Attend this session</button>}
      {course && <button className="text-button" onClick={() => openCourse({
        id: course.id, section: occurrence ? 'Timetable' : 'Assessments', assessmentId: deadline?.id || session?.assessmentId
      })}>{occurrence ? 'Open timetable' : deadline || session?.assessmentId ? 'Open assessment in course' : 'Open course'}</button>}
    </div>
    {postpone && canPostpone && <form onSubmit={event=>{
      event.preventDefault();
      const date = String(new FormData(event.currentTarget).get('postpone-date'));
      void save(() => services.previewScheduleChanges({reason:'Postpone '+session.title, applyIfSimple:true,
        intent:{postpone:{sessionId:session.id,date}}})).then(result => result.status === 'applied' ? close() : workflow({view:'review'})).catch(()=>{});
    }}>
      <label>Move the recommendation to<input type="date" name="postpone-date" required min={calendarDay(session.date,1)} max={s.semester.end}
        defaultValue={calendarDay(session.date,1)}/></label>
      <button disabled={busy}>Save day</button>
    </form>}
  </div>;
}

function ClassEdit({ s, occurrence, busy, save, close, back }: {
  s: StudentContext; occurrence: AcademicOccurrence; busy: boolean; save: Save; close: () => void; back: () => void;
}) {
  const activity = s.academicActivities?.find(item => item.id === occurrence.activityId);
  const [scope, setScope] = useState<'one' | 'future' | 'all'>('one');
  if (!activity) return <p>This class is no longer on the timetable.</p>;
  const date = occurrence.date;
  const effective = scope === 'all' ? (s.today > s.semester.start ? s.today : s.semester.start) : date;
  const base = scope === 'one' ? activityAt(activity, date) : seriesAt(activity, effective);
  const draft = base.schedule;
  if (!draft) return <p>Open the course timetable to add class times.</p>;
  const scheduledFields = scope === 'one' ? { ...draft, startDate: date, endDate: date, weekdays: [calendarWeekday(date)] } : draft;
  return <form onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const cancel = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('value') === 'cancel-class';
    if (cancel && !window.confirm('Cancel ' + (scope === 'one' ? 'this class on ' + longDate(date) : 'the selected classes') + '?')) return;
    const startTime = String(data.get('from')), endTime = String(data.get('to'));
    const prior = scope === 'one' ? activity.exceptions?.find(item => item.date === date)?.patch : undefined;
    const patch = cancel ? { ...prior, cancelled: true } : {
      ...prior,
      location: String(data.get('place')), schedule: { ...scheduledFields, startTime, endTime }
    };
    void save(() => services.editAcademicActivity({ id: activity.id, date, scope, patch }),
      cancel ? 'Class cancellation saved.' : 'Class times saved.').then(close).catch(() => {});
  }}>
    <label>Apply to<select value={scope} onChange={event => setScope(event.target.value as typeof scope)}>
      <option value="one">This class only</option><option value="future">This and later classes</option><option value="all">All remaining classes</option>
    </select></label>
    <div className="form-grid" key={scope}>
      <label>Starts<input name="from" type="time" required defaultValue={draft.startTime}/></label>
      <label>Ends<input name="to" type="time" required defaultValue={draft.endTime}/></label>
      <label>Location or link<input name="place" maxLength={300} defaultValue={base.location || ''}/></label>
    </div>
    <div className="form-actions">
      <button disabled={busy}>Save class</button>
      <button className="secondary" value="cancel-class" formNoValidate disabled={busy}>Cancel selected {scope === 'one' ? 'class' : 'classes'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={back}>Back</button>
    </div>
  </form>;
}
