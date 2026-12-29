import { displayCourseCode } from '../../../shared/courseIdentity';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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
import { longDate, monthDay } from './workspaceDates';
import { focusBySession, useLearningGuidance } from './LearningGuidance';

export function EventDetails({ s, entry, busy, save, close, workflow, editEvent, openCourse }: {
  s: StudentContext; entry: CalendarEntry; busy: boolean; save: Save; close: () => void;
  workflow: (workflow: Workflow) => void; editEvent: (start: EventStart) => void; openCourse: (selection: CourseSelection) => void;
}) {
  const [postpone, setPostpone] = useState(false);
  const [editing, setEditing] = useState(false);
  const [dedicating, setDedicating] = useState(false);
  const [changingContender, setChangingContender] = useState(false);
  const [pickCourseId, setPickCourseId] = useState(s.courses[0]?.id || '');
  const [pickAssessmentId, setPickAssessmentId] = useState('');
  const course = s.courses.find(c => c.id === entry.courseId);
  const session = entry.type === 'study' ? s.sessions.find(item => item.id === entry.id) : undefined;
  const isGeneralBlock = !!session && session.mode === 'timed' && (session.blockKind === 'general' || !session.courseId);
  const isDedicatedBlock = !!session && session.mode === 'timed' && !isGeneralBlock;
  const isProvisional = !!session && session.status === 'planned' && !session.reserved;
  const canEditBlock = !!session && session.status === 'planned' && session.date >= s.today;
  const deadline = entry.type === 'deadline' ? academicDeadlines(s).find(item => item.id === entry.id) : undefined;
  const canPostpone = session?.mode === 'flexible' && session.status === 'planned' && session.date >= s.today && !!session.assessmentId;
  const assessed = deadline && s.assessments.find(item => item.id === deadline.id);
  const commitment = entry.type === 'personal' || entry.type === 'work' ? s.commitments.find(item => item.id === entry.id) : undefined;
  const occurrence = entry.type === 'class' || entry.type === 'opportunity'
    ? academicOccurrences(s, entry.date, entry.date).find(item => item.id === entry.id) : undefined;
  const log = session && s.logs.find(item => item.sessionId === session.id);
  const zone = s.profile.timezone;
  const guidance = useLearningGuidance(s, session?.status === 'planned' && session.date >= s.today);
  const focus = session ? focusBySession(guidance.data?.items).get(session.id) : undefined;

  const blockRecs = useQuery({
    queryKey: ['block-recs', s.semester.id, s.revision, session?.id, session?.date, session?.durationMinutes, isProvisional ? 'contenders' : 'general'],
    queryFn: () => services.getBlockRecommendations({
      date: session!.date,
      durationMinutes: session!.durationMinutes,
      ...(isProvisional ? { excludeSessionId: session!.id } : {})
    }),
    enabled: session?.status === 'planned' && (isGeneralBlock || (isProvisional && changingContender))
  });

  if (editing && occurrence) return <ClassEdit s={s} occurrence={occurrence} busy={busy} save={save} close={close} back={() => setEditing(false)}/>;

  const courseAssessments = s.assessments
    .filter(a => a.courseId === pickCourseId && a.gradePercent === null && (!session || a.dueDate >= session.date))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  function confirmProvisional() {
    if (!session) return;
    void save(
      () => services.updateStudyBlock({ sessionId: session.id, reserved: true }),
      `Confirmed ${session.title}.`,
      {
        run: async () => {
          await services.updateStudyBlock({ sessionId: session.id, reserved: false });
        }
      }
    ).then(close).catch(() => {});
  }

  function convertToGeneral() {
    if (!session || session.mode !== 'timed') return;
    const prev = { ...session };
    void save(
      () => services.updateStudyBlock({ sessionId: session.id, blockKind: 'general' }),
      'Converted to general study time.',
      {
        run: async () => {
          await services.updateStudyBlock({
            sessionId: prev.id,
            blockKind: 'dedicated',
            courseId: prev.courseId,
            assessmentId: prev.assessmentId ?? null,
            title: prev.title,
            reserved: !!prev.reserved
          });
        }
      }
    ).then(close).catch(() => {});
  }

  function dedicateTo(courseId: string, assessmentId?: string, title?: string, keepProvisional = false) {
    if (!session || session.mode !== 'timed') return;
    const prev = { ...session };
    void save(
      () => services.updateStudyBlock({
        sessionId: session.id,
        blockKind: 'dedicated',
        courseId,
        assessmentId: assessmentId ?? null,
        ...(title ? { title } : {}),
        ...(keepProvisional ? { reserved: false } : {})
      }),
      keepProvisional ? `Switched suggestion to ${title || 'another task'}.` : 'Study block dedicated.',
      {
        run: async () => {
          await services.updateStudyBlock({
            sessionId: prev.id,
            blockKind: prev.blockKind ?? (prev.courseId ? 'dedicated' : 'general'),
            ...(prev.courseId ? { courseId: prev.courseId } : {}),
            assessmentId: prev.assessmentId ?? null,
            title: prev.title,
            reserved: !!prev.reserved
          });
        }
      }
    ).then(close).catch(() => {});
  }

  function deleteBlock(scope: 'one' | 'series' = 'one') {
    if (!session) return;
    const prev = { ...session };
    void save(
      () => services.deleteStudyBlock({ sessionId: session.id, scope }),
      scope === 'series' ? 'Recurring study blocks removed.' : isProvisional ? 'Suggestion dismissed.' : 'Study block removed.',
      scope === 'one' && prev.mode === 'timed'
        ? {
            run: async () => {
              await services.createStudyBlock({
                date: prev.date,
                start: prev.start,
                end: prev.end,
                blockKind: prev.blockKind ?? (prev.courseId ? 'dedicated' : 'general'),
                ...(prev.courseId ? { courseId: prev.courseId } : {}),
                ...(prev.assessmentId ? { assessmentId: prev.assessmentId } : {}),
                title: prev.title,
                reserved: !!prev.reserved
              });
            }
          }
        : undefined
    ).then(close).catch(() => {});
  }

  return <div className="event-detail">
    <p className={'event-detail-kind entry-' + entry.type}>
      {isProvisional ? 'Suggested study' : isGeneralBlock ? 'General study block' : entry.label}{course && ' · ' + displayCourseCode(course.code, course.name)}
      {session?.seriesId && ' · Repeats weekly'}
    </p>
    <dl className="detail-list">
      <div><dt>When</dt><dd>{deadline?.start && deadline.end && !entry.block
        ? localTime(deadline.start, zone) + ' to ' + localTime(deadline.end, zone)
        : longDate(entry.date) + ' · ' + entryTime(entry)}</dd></div>
      {commitment?.seriesId && <div><dt>Repeats</dt><dd>Weekly series</dd></div>}
      {commitment && !commitment.allDay && <div><dt>Full time</dt><dd>{localTime(commitment.start, zone)} to {localTime(commitment.end, zone)}</dd></div>}
      {occurrence?.location && <div><dt>Where</dt><dd>{occurrence.location}</dd></div>}
      {entry.source && <div><dt>Source</dt><dd><a href={entry.source} target="_blank" rel="noreferrer">School calendar</a></dd></div>}
      {deadline && <div><dt>Weight</dt><dd>{deadline.weightPercent === null ? 'Unknown' : deadline.weightPercent + '%'}</dd></div>}
      {deadline?.gradePercent != null && <div><dt>Grade</dt><dd>{deadline.gradePercent}%</dd></div>}
      {deadline?.submission && <div><dt>Submission</dt><dd>{deadline.submission}</dd></div>}
      {session && <div><dt>Duration</dt><dd>{session.durationMinutes} min{session.status === 'planned' ? ' (not yet completed)' : ''}</dd></div>}
      {log && <div><dt>Result</dt><dd>{log.outcome ? studyOutcomeLabels[log.outcome] + ' · ' + log.actualMinutes + ' min'
        : log.status === 'missed' ? 'Missed' : log.actualMinutes + ' min studied'}</dd></div>}
    </dl>

    {isGeneralBlock && session?.status === 'planned' && (
      <section className="block-recommendations" aria-label="Recommended work for this study block">
        <h3>Recommended for this block</h3>
        {blockRecs.isPending && <p className="quiet">Finding best tasks for this time…</p>}
        {blockRecs.data && blockRecs.data.length === 0 && (
          <p className="quiet">No upcoming dated assessments need work right now. Use this time for review or reading.</p>
        )}
        {blockRecs.data && blockRecs.data.length > 0 && (
          <ul className="recommendation-list">
            {blockRecs.data.map(rec => (
              <li key={rec.courseId + ':' + (rec.assessmentId || 'general')} className="recommendation-item">
                <div>
                  <strong>{displayCourseCode(rec.courseCode)} · {rec.title}</strong>
                  <small>{rec.reason}</small>
                  {rec.studyTip && <small className="quiet">Tip: {rec.studyTip}</small>}
                </div>
                {canEditBlock && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() => dedicateTo(rec.courseId, rec.assessmentId, rec.title)}
                  >
                    Dedicate
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    )}

    {focus && <p className="block-focus"><strong>Focus</strong> {focus}</p>}

    {session?.purpose && !focus && (
      <details className="workspace-disclosure">
        <summary>Study tip</summary>
        <p>{studyPurpose[session.purpose].approach}</p>
        {session.durationMinutes >= 45 && <p>Take a short break when you reach a stopping point.</p>}
      </details>
    )}

    <div className="form-actions">
      {canEditBlock && isProvisional && (
        <button type="button" disabled={busy} onClick={confirmProvisional}>Confirm session</button>
      )}
      {canEditBlock && isProvisional && session.mode === 'timed' && (
        <button
          type="button"
          className="secondary"
          aria-expanded={changingContender}
          onClick={() => setChangingContender(!changingContender)}
        >
          {changingContender ? 'Hide alternatives' : 'Change task'}
        </button>
      )}
      {session?.status === 'planned' && session.date <= s.today && <button className={isProvisional ? 'secondary' : undefined} onClick={() => workflow({ view: 'log', id: session.id })}>Log this session</button>}
      {canEditBlock && session.mode === 'flexible' && (
        <button className="secondary" onClick={() => workflow({ view: 'move', id: session.id })}>Reserve time</button>
      )}
      {canEditBlock && isGeneralBlock && s.courses.length > 0 && (
        <button type="button" className="secondary" onClick={() => setDedicating(!dedicating)}>
          {dedicating ? 'Cancel dedicate' : 'Dedicate to course…'}
        </button>
      )}
      {canEditBlock && isDedicatedBlock && (
        <button type="button" className="secondary" disabled={busy} onClick={convertToGeneral}>
          Convert to general study
        </button>
      )}
      {canEditBlock && session.mode === 'timed' && (
        <button className="text-button" onClick={() => workflow({ view: 'move', id: session.id })}>Move / resize</button>
      )}
      {canPostpone && <button className="text-button" aria-expanded={postpone} onClick={() => setPostpone(!postpone)}>Choose a later day</button>}
      {canEditBlock && (
        <button type="button" className="text-button danger" disabled={busy} onClick={() => deleteBlock('one')}>
          {isProvisional ? 'Dismiss' : 'Remove block'}
        </button>
      )}
      {canEditBlock && session.seriesId && (
        <button type="button" className="text-button danger" disabled={busy} onClick={() => deleteBlock('series')}>
          Remove future series
        </button>
      )}
      {deadline && deadline.gradePercent === null && <button className="secondary" onClick={() => workflow({ view: 'progress', id: deadline.id })}>Update progress</button>}
      {deadline && <button className="text-button" onClick={()=>workflow({view:'workload',id:deadline.id})}>Review workload</button>}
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

    {changingContender && isProvisional && canEditBlock && session?.mode === 'timed' && (
      <section className="block-recommendations" aria-label="Alternative study tasks">
        <h3>Switch this suggestion to</h3>
        {blockRecs.isPending && <p className="quiet">Finding alternative tasks…</p>}
        {blockRecs.data && blockRecs.data.length === 0 && (
          <p className="quiet">No other tasks fit this window right now.</p>
        )}
        {blockRecs.data && blockRecs.data.length > 0 && (
          <ul className="recommendation-list">
            {blockRecs.data.map(rec => (
              <li key={rec.courseId + ':' + (rec.assessmentId || 'general')} className="recommendation-item">
                <div>
                  <strong>{displayCourseCode(rec.courseCode)} · {rec.title}</strong>
                  <small>{rec.reason}</small>
                </div>
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => dedicateTo(rec.courseId, rec.assessmentId, rec.title, true)}
                >
                  Choose
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )}

    {dedicating && isGeneralBlock && canEditBlock && (
      <form className="edit-form" onSubmit={e => {
        e.preventDefault();
        dedicateTo(pickCourseId, pickAssessmentId || undefined);
      }}>
        <div className="form-grid">
          <label>
            Course
            <select value={pickCourseId} onChange={e => { setPickCourseId(e.target.value); setPickAssessmentId(''); }} required>
              {s.courses.map(c => <option key={c.id} value={c.id}>{c.code} · {c.name}</option>)}
            </select>
          </label>
          <label>
            Assessment (optional)
            <select value={pickAssessmentId} onChange={e => setPickAssessmentId(e.target.value)}>
              <option value="">General course study</option>
              {courseAssessments.map(a => <option key={a.id} value={a.id}>{a.title} ({monthDay(a.dueDate)})</option>)}
            </select>
          </label>
        </div>
        <button disabled={busy || !pickCourseId}>Save dedication</button>
      </form>
    )}

    {postpone && canPostpone && <form onSubmit={event=>{
      event.preventDefault();
      const date = String(new FormData(event.currentTarget).get('postpone-date'));
      void save(() => services.previewScheduleChanges({reason:'Postpone '+session.title, applyIfSimple:true,
        intent:{postpone:{sessionId:session.id,date}}})).then(result => result.status === 'applied' ? close() : workflow({view:'review'})).catch(()=>{});
    }}>
      <label>Move the recommendation to<WorkspaceDateField type="date" name="postpone-date" required min={calendarDay(session.date,1)} max={s.semester.end}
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
      <label>Starts<WorkspaceDateField name="from" type="time" required defaultValue={draft.startTime}/></label>
      <label>Ends<WorkspaceDateField name="to" type="time" required defaultValue={draft.endTime}/></label>
      <label>Location or link<input name="place" maxLength={300} defaultValue={base.location || ''}/></label>
    </div>
    <div className="form-actions">
      <button disabled={busy}>Save class</button>
      <button className="secondary" value="cancel-class" formNoValidate disabled={busy}>Cancel selected {scope === 'one' ? 'class' : 'classes'}</button>
      <button type="button" className="text-button" disabled={busy} onClick={back}>Back</button>
    </div>
  </form>;
}
