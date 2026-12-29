import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useRef, useState } from 'react';
import type { AcademicActivity, DraftActivity } from '../../../shared/types';
import { academicOccurrences, activityAt, calendarDay, activityLabels, isClassKind } from '../../../shared/academicCalendar';
import { displayCourseHours, displayCourseLocation, sourceOfficeHours } from '../../../shared/courseSource';
import { assessmentGroupId, assessmentGroups } from '../../../shared/syllabusReview';
import { describeAssessmentContribution } from '../../../shared/gradingEngine';
import { services } from '../../api';
import type { EditorProps } from './Editors';
import { ActivityFields, Evidence } from './SyllabusReview';
import { localTime } from './ProposalReview';
import { monthDay } from './workspaceDates';

export function AcademicActivities({ s, save, dirty: markDirty, forCourse, assessments = false, openWorkload, selectedId, onClearHighlight }: EditorProps & {
  forCourse: string; assessments?: boolean; openWorkload?: (id: string) => void; selectedId?: string; onClearHighlight?: () => void;
}) {
  const dirty = (value: boolean) => markDirty(value, 'activity-draft');
  const [edit, setEdit] = useState<DraftActivity | null>(null);
  const [id, setId] = useState('');
  const [scope, setScope] = useState<'one' | 'future' | 'all'>('future');
  const [date, setDate] = useState(s.today);
  const [notice, setNotice] = useState('');
  const [quickFillId, setQuickFillId] = useState<string | null>(null);
  const [quickDate, setQuickDate] = useState('');
  const [quickWeight, setQuickWeight] = useState('');
  const [quickBusy, setQuickBusy] = useState(false);
  const selectedRow = useRef<HTMLElement>(null);
  useEffect(() => {
    if (selectedId) selectedRow.current?.scrollIntoView({ block: 'nearest' });
  }, [selectedId]);
  const course = s.courses.find(item => item.id === forCourse);
  const groups = assessments ? assessmentGroups(s, forCourse) : [];
  const rows = (s.academicActivities || []).filter(item => item.courseId === forCourse &&
    (assessments ? item.kind === 'assessment' && !item.aggregate && !assessmentGroupId(item, groups) : item.kind !== 'assessment' && !isClassKind(item.kind)));
  const next = assessments ? [] : academicOccurrences(s, s.today, calendarDay(s.today, 13)).filter(item =>
    item.courseId === forCourse && item.optional && ['officeHours', 'review', 'help'].includes(item.kind));
  function begin() {
    setId('');
    setEdit(assessments ? { kind: 'assessment', title: '', optional: false, confirmed: false } :
      { kind: 'lecture', title: 'Lecture', optional: false, confirmed: false,
        schedule: { startDate: s.today, endDate: s.semester.end, weekdays: [], startTime: '', endTime: '' } });
  }
  function finish() { setEdit(null); dirty(false); }
  return <section className="card">
    <div className="section-heading"><h3>{assessments ? 'Assessments with incomplete details' : 'Other course items'}</h3>
      <button className="secondary" disabled={!!edit} onClick={begin}>{assessments ? 'Add incomplete assessment' : 'Add course item'}</button></div>
    {notice && <p role="alert">{notice}</p>}
    {edit && <form id="activity-draft" className="edit-form" onSubmit={async event => {
      event.preventDefault();
      const { title, schedule, location, optional, confirmed, section, person, contactId, appointmentOnly,
        dueDate, weightPercent, aggregate, submission } = edit;
      try {
        await save(() => id && edit.kind !== 'assessment'
          ? services.editAcademicActivity({ id, date, scope, patch: { title, schedule, location, optional, confirmed,
            section, person, contactId, appointmentOnly, dueDate, weightPercent, aggregate, submission } })
          : services.saveAcademicActivity({ activity: { ...edit, remainingCorrection:undefined,workload:undefined, estimatedStudyMinutes:undefined, id: id || undefined, courseId: forCourse } as Omit<AcademicActivity, 'id'> }));
        finish();
      } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not save course item.'); }
    }}>
      <ActivityFields lockKind={!!id || assessments} value={edit} onChange={value => { setEdit(value); dirty(true); }}/>
      {edit.kind === 'officeHours' && <label>Course contact<select value={edit.contactId || ''} onChange={event => {
        const person = course?.details?.people?.find(item => item.id === event.target.value);
        setEdit({ ...edit, contactId: person?.id ?? null, person: person?.name ?? '' });
        dirty(true);
      }}><option value="">Unknown</option>{course?.details?.people?.filter(person => person.name || person.email).map(person =>
        <option key={person.id} value={person.id}>{person.name || person.email}</option>)}</select></label>}
      {id && edit.kind !== 'assessment' && <>
        <label>Apply to<select value={scope} onChange={event => setScope(event.target.value as typeof scope)}>
          <option value="one">This session only</option><option value="future">This and later sessions</option><option value="all">All remaining sessions</option>
        </select></label>
        <label>Effective date<WorkspaceDateField required type="date" min={s.today} max={s.semester.end} value={date} onChange={event => {
          setDate(event.target.value);
          const original = s.academicActivities?.find(item => item.id === id);
          if (original) setEdit(activityAt(original, event.target.value));
        }}/></label>
      </>}
      <div className="form-actions">
        <button>Save {assessments ? 'assessment' : 'course item'}</button>
        {id && edit.kind !== 'assessment' && <button type="button" className="secondary"
          onClick={() => void save(() => services.editAcademicActivity({ id, date, scope, patch: { cancelled: true } }))
            .then(finish).catch(error => setNotice(error.message))}>Cancel selected sessions</button>}
        <button type="button" className="secondary" onClick={finish}>Close editor</button>
      </div>
    </form>}
    {rows.map(item => {
      const current = activityAt(item, s.today);
      const evidence = current.kind === 'officeHours' && !current.appointmentOnly && !current.schedule
        ? current.evidence?.map(source => sourceOfficeHours(source.text)).filter(value => value !== undefined) : undefined;
      const suggested = evidence?.length === 1 ? evidence[0] : undefined;
      const detail = assessments
        ? [item.dueDate ? monthDay(item.dueDate) : 'Date to be announced',
          describeAssessmentContribution(item.title,item.weightPercent,s.courses.find(course=>course.id===item.courseId)?.details?.gradingPolicy,item.parentTitle,item.optionalAssessment)]
        : [activityLabels[item.kind], current.optional ? 'Optional' : current.confirmed ? 'Confirmed' : 'Unconfirmed',
          current.schedule ? displayCourseHours(current.schedule) : current.appointmentOnly ? 'By appointment' :
            suggested ? displayCourseHours(suggested) : 'Times to be announced', displayCourseLocation(current.location)];
      const missingDateOrWeight = assessments && (!item.dueDate || item.weightPercent == null);
      const highlighted = selectedId === item.id;
      return <article className={'session activity-row' + (highlighted ? ' highlighted-row' : '')} key={item.id}
        ref={highlighted ? selectedRow : undefined}
        onClick={highlighted && onClearHighlight ? event => {
          if (!(event.target as HTMLElement).closest('button, form, input, a')) onClearHighlight();
        } : undefined}>
        <div className="activity-row-main">
          <strong>{current.title}</strong>
          <p>{detail.filter(Boolean).join(' · ')}</p>
          {id === item.id && edit && <Evidence evidence={item.evidence}/>}
          {quickFillId === item.id && assessments && <form className="quick-fill-bar" onSubmit={async event => {
            event.preventDefault();
            setQuickBusy(true);
            setNotice('');
            try {
              await save(() => services.saveAcademicActivity({
                activity: {
                  ...item,
                  remainingCorrection: undefined,
                  workload: undefined,
                  estimatedStudyMinutes: undefined,
                  dueDate: quickDate || item.dueDate || undefined,
                  weightPercent: quickWeight.trim() !== '' ? Number(quickWeight) : item.weightPercent
                } as Omit<AcademicActivity, 'id'>
              }), 'Assessment details saved.');
              setQuickFillId(null);
            } catch (error) {
              setNotice(error instanceof Error ? error.message.replace(/^[A-Z_]+:\s*/, '') : 'Could not save details.');
            } finally { setQuickBusy(false); }
          }}>
            <div className="form-grid">
              {!item.dueDate && <label>Due date
                <WorkspaceDateField type="date" min={s.semester.start} max={s.semester.end} value={quickDate} onChange={e => setQuickDate(e.target.value)}/>
              </label>}
              {item.weightPercent == null && <label>Weight (%)
                <input type="number" min={0} max={100} step="any" placeholder="e.g. 15" value={quickWeight} onChange={e => setQuickWeight(e.target.value)}/>
              </label>}
            </div>
            <div className="form-actions">
              <button disabled={quickBusy || (!quickDate && quickWeight.trim() === '')}>Save</button>
              <button type="button" className="secondary" disabled={quickBusy} onClick={() => setQuickFillId(null)}>Cancel</button>
            </div>
          </form>}
        </div>
        <div className="form-actions">
          {highlighted && onClearHighlight && <button type="button" className="text-button" aria-label="Clear highlight" onClick={onClearHighlight}>Clear</button>}
          {missingDateOrWeight && quickFillId !== item.id && <button type="button" className="secondary" disabled={!!edit} onClick={() => {
            setQuickFillId(item.id);
            setQuickDate(item.dueDate || '');
            setQuickWeight(item.weightPercent != null ? String(item.weightPercent) : '');
          }}>{!item.dueDate ? 'Set date' : 'Set weight'}</button>}
          {assessments && openWorkload && !item.optionalAssessment && <button className="text-button" disabled={!!edit} onClick={() => openWorkload(item.id)}>Workload</button>}
          <button className="text-button" disabled={!!edit} onClick={() => {
            const startDate = s.today < s.semester.start ? s.semester.start : s.today;
            setQuickFillId(null);
            setId(item.id); setDate(startDate);
            setEdit(suggested ? { ...current, schedule: { ...suggested, startDate, endDate: s.semester.end } } : current);
            setNotice(''); dirty(true);
          }}>Edit details</button>
        </div>
      </article>;
    })}
    {!assessments && next.length > 0 && <>
      <h3>Available help</h3>
      <p>Optional sessions only reserve time if you choose to attend.</p>
      {next.map(item => <article className="session" key={item.id}>
        <div><strong>{item.title}</strong><p>{localTime(item.start, s.profile.timezone)} · {item.location || 'Location unknown'}</p></div>
        <button className="secondary" onClick={() => void save(() => services.attendAcademicOpportunity({
          activityId: item.activityId, date: item.date
        })).catch(error => setNotice(error.message))}>Attend this session</button>
      </article>)}
    </>}
  </section>;
}
