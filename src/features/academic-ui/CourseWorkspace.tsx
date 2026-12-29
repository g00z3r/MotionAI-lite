import { WorkspaceDateField } from './WorkspaceDateField';
import { importedCourseCode } from '../../../shared/courseIdentity';
import { seriesAt } from '../../../shared/academicCalendar';
import { assessmentKind, assessmentKindLabels, nextCourseColor } from '../../../shared/studyWorkload';
import { useEffect, useState } from 'react';
import type { Assessment, Course } from '../../../shared/types';
import { assessmentGroupId, assessmentGroups } from '../../../shared/syllabusReview';
import { deliveryLabel } from '../../../shared/academicCalendar';
import { services } from '../../api';
import { AcademicActivities } from './AcademicActivities';
import { AssessmentGroups } from './AssessmentGroups';
import { CourseContacts, editableContacts } from './CourseContacts';
import { CourseTimetable, timetableNeedsTimes } from './CourseTimetable';
import { Documents, type EditorProps } from './Editors';
import { GradeButton, StudyTarget } from './CommandCentre';
import { TeachingExceptions } from './TeachingExceptions';
import { CourseIdentityFields } from './SyllabusResolutionPanel';
import { monthDay } from './workspaceDates';
import { displayCourseHours, displayCourseLocation, explicitContactName, sourceOfficeHours } from '../../../shared/courseSource';

const sections = ['Assessments', 'Timetable', 'Documents', 'Course info', 'Study target'] as const;
export type CourseSection = typeof sections[number];
export type CourseSelection = { id: string; section: CourseSection; assessmentId?: string; adding?: boolean };

export function CourseWorkspace({ selection, select, grade, openWorkload, openProgress, openTimetableImport, ...editor }: EditorProps & {
  selection: CourseSelection; select: (selection: CourseSelection) => void; grade: (id: string) => void; openWorkload: (id: string) => void;
  openProgress: (id: string) => void;
  openTimetableImport: () => void;
}) {
  const { s, openImport } = editor;
  const course = s.courses.find(item => item.id === selection.id) || s.courses[0];
  const goal = s.goals.find(item => item.courseId === course?.id);
  return <section className="workspace-page course-page">
    <div className="page-heading"><h1 tabIndex={-1}>Courses</h1>
      <div className="form-actions"><button onClick={openImport}>Import syllabi</button>
        <button className="secondary" onClick={openTimetableImport}>Import timetable</button>
        <button className="secondary" onClick={() => select({ id: course?.id || '', section: 'Course info', adding: true })}>Add manually</button></div>
    </div>
    <DuplicateCourses editor={editor} openCourse={id => select({ id, section: 'Assessments' })}/>
    {!course && !selection.adding && <p className="empty-line">Upload your syllabi or add a course manually to get started.</p>}
    <div className="course-workspace">
      {s.courses.length > 0 && <nav aria-label="Your courses" className="course-nav">
        {s.courses.map(item => <button type="button" key={item.id} className="text-button" title={item.name}
          aria-current={!selection.adding && course?.id === item.id ? 'page' : undefined}
          onClick={() => select({ id: item.id, section: 'Assessments' })}>
          <span className="course-mark" style={{ background: item.color }} aria-hidden="true"/>
          <span><strong>{importedCourseCode(item.code, item.name) ?? item.code}</strong><small>{item.name}</small></span>
        </button>)}
      </nav>}
      {selection.adding ? <div className="course-detail">
        <h2>New course</h2>
        <CourseForm key="new" {...editor} done={id => select({ id, section: 'Timetable' })}
          cancel={() => select({ id: course?.id || '', section: 'Assessments' })}/>
      </div> : course && <div className="course-detail">
        <div className="section-heading course-header">
          <div className="course-title">
            <small>{importedCourseCode(course.code, course.name) ?? course.code}</small>
            <h2>{course.name}</h2>
          </div>
          <label className="course-colour" title="Change course colour" style={{ backgroundColor: course.color }}>
            <input type="color" aria-label="Change course colour" key={course.id + course.color} defaultValue={course.color}
              onBlur={event => {
                const color = event.currentTarget.value;
                if (color !== course.color) void editor.save(() => services.saveCourse({ ...course, color }), 'Course colour saved.').catch(() => {});
              }}/>
          </label>
        </div>
        <nav className="workspace-tabs" aria-label={course.code + ' sections'}>
          {sections.map(section => <button key={section} className="text-button" aria-current={selection.section === section ? 'page' : undefined}
            onClick={() => select({ id: course.id, section })}>
            {section}{section === 'Timetable' && timetableNeedsTimes(s, course.id) && <span className="needs-attention-tag">(Needs times)</span>}
          </button>)}
        </nav>
        <div key={course.id + selection.section}>
          {selection.section === 'Assessments' && <Assessments {...editor} course={course} grade={grade} openWorkload={openWorkload} openProgress={openProgress} selectedId={selection.assessmentId} onClearHighlight={() => select({ id: course.id, section: 'Assessments' })}/>}
          {selection.section === 'Timetable' && <>
            <CourseTimetable {...editor} course={course}/>
            <details className="workspace-disclosure"><summary>Class cancellations and breaks</summary><TeachingExceptions {...editor} courseId={course.id}/></details>
            <details className="workspace-disclosure"><summary>Office hours, optional sessions and other course items</summary><AcademicActivities {...editor} forCourse={course.id}/></details>
          </>}
          {selection.section === 'Documents' && <Documents {...editor} forCourse={course.id}/>}
          {selection.section === 'Course info' && <CourseInfo {...editor} course={course}/>}
          {selection.section === 'Study target' && <CourseStudyPreferences goal={goal} {...editor}/>}
        </div>
      </div>}
    </div>
  </section>;
}

function DuplicateCourses({ editor, openCourse }: { editor: EditorProps; openCourse: (id: string) => void }) {
  const { s, save } = editor;
  const [selected, select] = useState<string>();
  const [saving, setSaving] = useState(false);
  const linked = new Set(s.lmsImports?.map(item => item.courseId));
  const candidates = s.courses.flatMap(source => {
    const code = importedCourseCode(source.code);
    if (!linked.has(source.id) || !code) return [];
    const targets = s.courses.filter(target => target.id !== source.id && importedCourseCode(target.code) === code &&
      (!linked.has(target.id) || source.code !== code && target.code === code));
    return targets.length === 1 ? [{ source, target: targets[0], code }] : [];
  });
  if (!candidates.length) return null;
  return <details className="workspace-section duplicate-courses">
    <summary>Review duplicate courses <small>{candidates.length}</small></summary>
    <div className="disclosure-body">
      {candidates.map(({ source, target, code }) => {
        const open = selected === source.id;
        const assessments = s.assessments.filter(row => row.courseId === source.id).length +
          (s.academicActivities?.filter(row => row.courseId === source.id && row.kind === 'assessment').length ?? 0);
        const documents = s.documents.filter(row => row.courseId === source.id).length;
        const sessions = s.sessions.filter(row => row.courseId === source.id).length;
        return <div className="duplicate-course" key={source.id}>
          <div className="section-heading">
            <div><strong>{code}</strong><p>{target.name}</p></div>
            <button type="button" className="secondary" aria-expanded={open} disabled={saving}
              onClick={() => select(open ? undefined : source.id)}>{open ? 'Close' : 'Review'}</button>
          </div>
          {open && <div className="duplicate-course-review">
            <p>Combine the imported course, {source.name}, with {target.name}.</p>
            <p>{assessments} assessments, {documents} documents and {sessions} study blocks will be reconciled.
              Calendar times, deadlines and logged study are preserved. Matching assignments with no separate study history can be linked to the saved assessment.</p>
            <button type="button" disabled={saving} onClick={async () => {
              setSaving(true);
              try {
                const result = await save(() => services.consolidateImportedCourse({
                  semesterId: s.semester.id, sourceRevision: s.revision, importedCourseId: source.id, savedCourseId: target.id
                }), code + ' combined.');
                select(undefined);
                openCourse(result.id);
              } catch { /* The workspace shows the service error. */ }
              finally { setSaving(false); }
            }}>Combine courses</button>
          </div>}
        </div>;
      })}
    </div>
  </details>;
}

function CourseStudyPreferences({ goal, save, dirty }: EditorProps & { goal?: Parameters<typeof StudyTarget>[0]['goal'] }) {
  const [editing, setEditing] = useState(false);
  return <div className="edit-form">
    <p>Study suggestions adapt to deadlines, time available, and the progress you share.</p>
    {goal && (editing ? <>
      <StudyTarget goal={goal} save={save} dirty={dirty}/>
      <button className="text-button" onClick={() => { dirty(false, 'goal-draft'); setEditing(false); }}>Close study preferences</button>
    </> : <button className="secondary" onClick={() => setEditing(true)}>Set course study preferences</button>)}
  </div>;
}

const quickWeekdays = [
  { id: 1, label: 'Mon' },
  { id: 2, label: 'Tue' },
  { id: 3, label: 'Wed' },
  { id: 4, label: 'Thu' },
  { id: 5, label: 'Fri' }
] as const;

function CourseInfo({ course, ...editor }: EditorProps & { course: Course }) {
  const [editing, setEditing] = useState(false);
  const [quickClassroom, setQuickClassroom] = useState(false);
  const [classroomDelivery, setClassroomDelivery] = useState(course.details?.delivery || '');
  const [classroomSection, setClassroomSection] = useState(course.details?.section || '');
  const [classroomLocation, setClassroomLocation] = useState(course.details?.location || '');
  const [quickHoursFor, setQuickHoursFor] = useState<string | null>(null);
  const [quickHoursDays, setQuickHoursDays] = useState<number[]>([1]);
  const [quickHoursStart, setQuickHoursStart] = useState('14:00');
  const [quickHoursEnd, setQuickHoursEnd] = useState('15:00');
  const [quickHoursAppt, setQuickHoursAppt] = useState(false);
  const [quickHoursLocation, setQuickHoursLocation] = useState('');
  const [quickHoursActivityId, setQuickHoursActivityId] = useState<string | undefined>();
  const [quickBusy, setQuickBusy] = useState(false);

  const originals = editableContacts(course.details);
  const people = originals.map(person => {
    if (person.name || !person.email) return person;
    const candidates = new Set(person.evidence?.map(source => explicitContactName(source.text, person.email!)).filter(Boolean));
    return candidates.size === 1 ? { ...person, name: [...candidates][0] } : person;
  });
  const recovered = people.some((person, index) => person.name && !originals[index].name);

  const linkedOfficeHours = (contactId: string, contactName?: string) =>
    (editor.s.academicActivities ?? []).filter(activity =>
      activity.kind === 'officeHours' && activity.courseId === course.id &&
      (activity.contactId === contactId || (!activity.contactId && !!contactName && activity.person?.toLowerCase() === contactName.toLowerCase())))
      .map(activity => ({ raw: activity, current: seriesAt(activity, editor.s.today) }))
      .filter(({ current }) => !current.cancelled);

  const contactHours = (contactId: string, contactName?: string) => {
    const linked = linkedOfficeHours(contactId, contactName);
    const scheduled = new Map<string, number>();
    const notes = new Set<string>();
    let tbaActivityId: string | undefined;
    const addSchedule = (schedule: { weekdays: number[]; startTime: string; endTime: string }) => {
      for (const day of schedule.weekdays) scheduled.set(displayCourseHours({ ...schedule, weekdays: [day] }), day);
    };
    for (const { raw, current } of linked) {
      if (current.schedule?.weekdays.length && current.schedule.startTime && current.schedule.endTime) {
        addSchedule(current.schedule);
      } else if (current.appointmentOnly) {
        notes.add('By appointment');
      } else {
        const source = current.evidence?.[0]?.text.trim();
        const suggested = source && sourceOfficeHours(source);
        if (suggested) addSchedule(suggested);
        else {
          notes.add('Times to be announced');
          tbaActivityId ??= raw.id;
        }
      }
    }
    return {
      rows: [...[...scheduled].sort((a, b) => a[1] - b[1]).map(([label]) => label), ...notes],
      isTba: notes.has('Times to be announced'),
      tbaActivityId,
      firstActivityId: linked[0]?.raw.id
    };
  };

  function openQuickHours(person: (typeof people)[number], existingId?: string) {
    const existing = existingId ? (editor.s.academicActivities ?? []).find(a => a.id === existingId) : undefined;
    const cur = existing ? seriesAt(existing, editor.s.today) : undefined;
    setQuickHoursFor(person.id);
    setQuickHoursActivityId(existingId);
    setQuickHoursDays(cur?.schedule?.weekdays?.length ? [...cur.schedule.weekdays] : [1]);
    setQuickHoursStart(cur?.schedule?.startTime || '14:00');
    setQuickHoursEnd(cur?.schedule?.endTime || '15:00');
    setQuickHoursAppt(!!cur?.appointmentOnly);
    setQuickHoursLocation(cur?.location || person.office || '');
  }

  async function saveQuickHours(person: (typeof people)[number]) {
    if (!quickHoursAppt && (!quickHoursDays.length || quickHoursStart >= quickHoursEnd)) return;
    const startDate = editor.s.today < editor.s.semester.start ? editor.s.semester.start : editor.s.today;
    const schedule = quickHoursAppt ? undefined : {
      startDate,
      endDate: editor.s.semester.end,
      weekdays: [...quickHoursDays].sort((a, b) => a - b),
      startTime: quickHoursStart,
      endTime: quickHoursEnd
    };
    setQuickBusy(true);
    try {
      await editor.save(() => quickHoursActivityId
        ? services.editAcademicActivity({
            id: quickHoursActivityId,
            date: startDate,
            scope: 'all',
            patch: {
              title: person.name ? `${person.name} office hours` : 'Office hours',
              contactId: person.id,
              person: person.name || person.email || undefined,
              location: quickHoursLocation.trim() || undefined,
              appointmentOnly: quickHoursAppt,
              schedule,
              confirmed: !quickHoursAppt,
              optional: true,
              cancelled: false
            }
          })
        : services.saveAcademicActivity({
            activity: {
              courseId: course.id,
              kind: 'officeHours',
              title: person.name ? `${person.name} office hours` : 'Office hours',
              contactId: person.id,
              person: person.name || person.email || undefined,
              location: quickHoursLocation.trim() || undefined,
              appointmentOnly: quickHoursAppt,
              schedule,
              optional: true,
              confirmed: !quickHoursAppt
            }
          }), 'Office hours saved.');
      setQuickHoursFor(null);
    } catch {} finally { setQuickBusy(false); }
  }

  const classroomText = [deliveryLabel(course.details?.delivery), course.details?.section, displayCourseLocation(course.details?.location)].filter(Boolean).join(' · ');

  return editing ? <CourseForm {...editor} course={course} done={() => setEditing(false)} cancel={() => setEditing(false)}/> : <div className="course-info-stack">
    <section className="course-info-card">
      <div className="section-heading">
        <h3>Classroom &amp; delivery</h3>
        <div className="form-actions">
          {!classroomText && !quickClassroom && (
            <button type="button" className="secondary" onClick={() => {
              setClassroomDelivery(course.details?.delivery || '');
              setClassroomSection(course.details?.section || '');
              setClassroomLocation(course.details?.location || '');
              setQuickClassroom(true);
            }}>+ Quick fill</button>
          )}
          <button className="secondary" onClick={() => setEditing(true)}>Edit course</button>
        </div>
      </div>
      {classroomText ? <p className="course-info-summary">{classroomText}</p>
        : !quickClassroom && <p className="quiet">No classroom details saved yet.</p>}
      {quickClassroom && <form className="quick-fill-bar" onSubmit={async event => {
        event.preventDefault();
        setQuickBusy(true);
        try {
          await editor.save(() => services.saveCourse({
            ...course,
            details: {
              ...course.details,
              delivery: classroomDelivery.trim() || undefined,
              section: classroomSection.trim() || undefined,
              location: classroomLocation.trim() || undefined
            }
          }), 'Classroom details saved.');
          setQuickClassroom(false);
        } catch {} finally { setQuickBusy(false); }
      }}>
        <div className="form-grid">
          <label>Delivery<input maxLength={100} placeholder="In-person, Online, Hybrid" value={classroomDelivery} onChange={e => setClassroomDelivery(e.target.value)}/></label>
          <label>Section<input maxLength={80} placeholder="e.g. C01" value={classroomSection} onChange={e => setClassroomSection(e.target.value)}/></label>
          <label>Room or link<input maxLength={200} placeholder="e.g. MDCL 1105" value={classroomLocation} onChange={e => setClassroomLocation(e.target.value)}/></label>
        </div>
        <div className="form-actions">
          <button disabled={quickBusy}>Save details</button>
          <button type="button" className="secondary" disabled={quickBusy} onClick={() => setQuickClassroom(false)}>Cancel</button>
        </div>
      </form>}
    </section>

    <section className="course-info-card">
      <div className="section-heading">
        <h3>Contacts</h3>
        <div className="form-actions">
          {recovered && <button className="text-button" onClick={() => void editor.save(() =>
            services.saveCourse({ ...course, details: { ...course.details, people } }), 'Contact names saved.').catch(() => {})}>Save names from syllabus</button>}
          <button type="button" className="text-button" onClick={() => setEditing(true)}>Manage contacts</button>
        </div>
      </div>
      {people.length ? <ul className="contact-card-list">{people.map(person => {
        const info = contactHours(person.id, person.name);
        return <li key={person.id} className="contact-info-item">
          <div className="contact-info-main">
            <span className="contact-avatar" aria-hidden="true">{(person.name || person.email || '?').trim().charAt(0).toUpperCase()}</span>
            <div className="contact-info-copy">
              <div className="contact-info-name">
                <strong>{person.name || person.email || 'Course contact'}</strong>
                {person.role && person.role !== 'other' && <span className="contact-role-pill">{person.role === 'ta' ? 'Teaching assistant' : 'Instructor'}</span>}
              </div>
              {person.name && person.email && <a href={'mailto:' + person.email}>{person.email}</a>}
              {(person.office || person.other) && <span className="quiet">{[displayCourseLocation(person.office), person.other].filter(Boolean).join(' · ')}</span>}
            </div>
            {!info.rows.length && quickHoursFor !== person.id && (
              <button type="button" className="text-button" onClick={() => openQuickHours(person)}>+ Add office hours</button>
            )}
          </div>
          {quickHoursFor === person.id && !info.rows.length && <form className="quick-fill-bar" onSubmit={e => { e.preventDefault(); void saveQuickHours(person); }}>
            <div className="quick-fill-days">
              {quickWeekdays.map(day => <button key={day.id} type="button" className={'survey-chip survey-chip-sm' + (quickHoursDays.includes(day.id) ? ' is-selected' : '')}
                disabled={quickHoursAppt}
                onClick={() => setQuickHoursDays(prev => prev.includes(day.id) ? prev.filter(d => d !== day.id) : [...prev, day.id])}>{day.label}</button>)}
              <label className="quick-fill-check"><input type="checkbox" checked={quickHoursAppt} onChange={e => setQuickHoursAppt(e.target.checked)}/> By appointment</label>
            </div>
            {!quickHoursAppt && <div className="form-grid">
              <label>From<WorkspaceDateField type="time" required value={quickHoursStart} onChange={e => setQuickHoursStart(e.target.value)}/></label>
              <label>To<WorkspaceDateField type="time" required value={quickHoursEnd} onChange={e => setQuickHoursEnd(e.target.value)}/></label>
              <label>Location / link<input maxLength={200} placeholder="e.g. CNH 228" value={quickHoursLocation} onChange={e => setQuickHoursLocation(e.target.value)}/></label>
            </div>}
            <div className="form-actions">
              <button disabled={quickBusy || (!quickHoursAppt && (!quickHoursDays.length || quickHoursStart >= quickHoursEnd))}>Save office hours</button>
              <button type="button" className="secondary" disabled={quickBusy} onClick={() => setQuickHoursFor(null)}>Cancel</button>
            </div>
          </form>}
        </li>;
      })}</ul> : <p className="quiet">No contacts saved.</p>}
    </section>

    {people.some(person => contactHours(person.id, person.name).rows.length > 0) && <section className="course-info-card contact-hours">
      <h3>Office hours</h3>
      <dl>{people.map(person => {
        const info = contactHours(person.id, person.name);
        if (!info.rows.length) return null;
        return <div key={person.id} className="office-hours-entry">
          <div className="office-hours-header">
            <dt>{person.name || person.email || 'Course contact'}</dt>
            {quickHoursFor !== person.id && (
              <button type="button" className={info.isTba ? 'secondary quick-fill-trigger' : 'text-button'}
                onClick={() => openQuickHours(person, info.tbaActivityId ?? info.firstActivityId)}>
                {info.isTba ? 'Fill in times' : 'Edit hours'}
              </button>
            )}
          </div>
          {info.rows.map(row => <dd key={row} className={row === 'Times to be announced' ? 'tba-value' : undefined}>{row}</dd>)}
          {quickHoursFor === person.id && <form className="quick-fill-bar" onSubmit={e => { e.preventDefault(); void saveQuickHours(person); }}>
            <div className="quick-fill-days">
              {quickWeekdays.map(day => <button key={day.id} type="button" className={'survey-chip survey-chip-sm' + (quickHoursDays.includes(day.id) ? ' is-selected' : '')}
                disabled={quickHoursAppt}
                onClick={() => setQuickHoursDays(prev => prev.includes(day.id) ? prev.filter(d => d !== day.id) : [...prev, day.id])}>{day.label}</button>)}
              <label className="quick-fill-check"><input type="checkbox" checked={quickHoursAppt} onChange={e => setQuickHoursAppt(e.target.checked)}/> By appointment</label>
            </div>
            {!quickHoursAppt && <div className="form-grid">
              <label>From<WorkspaceDateField type="time" required value={quickHoursStart} onChange={e => setQuickHoursStart(e.target.value)}/></label>
              <label>To<WorkspaceDateField type="time" required value={quickHoursEnd} onChange={e => setQuickHoursEnd(e.target.value)}/></label>
              <label>Location / link<input maxLength={200} placeholder="e.g. CNH 228" value={quickHoursLocation} onChange={e => setQuickHoursLocation(e.target.value)}/></label>
            </div>}
            <div className="form-actions">
              <button disabled={quickBusy || (!quickHoursAppt && (!quickHoursDays.length || quickHoursStart >= quickHoursEnd))}>Save office hours</button>
              <button type="button" className="secondary" disabled={quickBusy} onClick={() => setQuickHoursFor(null)}>Cancel</button>
            </div>
          </form>}
        </div>;
      })}</dl>
    </section>}
  </div>;
}

function CourseForm({ s, course, save, dirty, done, cancel }: EditorProps & {
  course?: Course; done: (id: string) => void; cancel: () => void;
}) {
  const [original] = useState<Parameters<typeof services.saveCourse>[0]>(course ||
    { code: '', name: '', color: nextCourseColor(s.courses.map(c => c.color)), difficulty: 3, confidence: 3, targetGrade: 85 });
  const [draft, setDraft] = useState(original);
  const values=(item:typeof draft)=>JSON.stringify([item.code.trim(),item.name.trim(),item.color,item.difficulty,item.confidence,item.targetGrade,
    item.details?.gradingMode||'weighted',item.details?.delivery?.trim()||'',item.details?.people||[]]);
  const changed=values(draft)!==values(original);
  useEffect(()=>{dirty(changed,'course-draft');},[changed]);
  return <form id="course-draft" className="edit-form" onSubmit={async event => {
    event.preventDefault();
    try {
      let id = '';
      await save(async () => { id = (await services.saveCourse({...draft,code:draft.code.trim(),name:draft.name.trim()})).id; });
      if (!dirty(false, 'course-draft')) done(id);
    } catch {}
  }}>
    <CourseIdentityFields code={draft.code} name={draft.name} required onCode={code=>setDraft({...draft, code})} onName={name=>setDraft({...draft, name})}/>
    <details className="workspace-disclosure"><summary>{course ? 'Grading and planning preferences' : 'Optional course details'}</summary>
      <div className="disclosure-body form-grid">
        <label>Colour<input type="color" value={draft.color} onChange={event => setDraft({...draft, color: event.target.value})}/></label>
        <label>Grading<select value={draft.details?.gradingMode || 'weighted'} onChange={event => setDraft({...draft, details: {
          ...draft.details, gradingMode: event.target.value as NonNullable<Course['details']>['gradingMode']
        }})}><option value="weighted">Weighted percentage</option><option value="passFail">Pass/fail</option>
          <option value="informational">Alternative or complex grading</option></select></label>
        <label>Delivery<input maxLength={100} value={draft.details?.delivery || ''} onChange={event => setDraft({...draft, details: {...draft.details, delivery: event.target.value}})}/></label>
        {(['difficulty', 'confidence', 'targetGrade'] as const).map(key => <label key={key}>
          {{ difficulty: 'Difficulty (1–5)', confidence: 'Confidence (1–5)', targetGrade: 'Target grade (%)' }[key]}
          <input required type="number" min={key === 'targetGrade' ? 0 : 1} max={key === 'targetGrade' ? 100 : 5}
            value={draft[key]} onChange={event => setDraft({...draft, [key]: Number(event.target.value)})}/>
        </label>)}
      </div>
    </details>
    <details className="workspace-disclosure"><summary>Course contacts</summary><div className="disclosure-body"><CourseContacts people={editableContacts(draft.details)} onChange={people => {
      setDraft({...draft, details: {...draft.details, people}});
    }}/></div></details>
    <div className="form-actions"><button>Save course</button><button type="button" className="secondary"
      onClick={() => { dirty(false, 'course-draft'); cancel(); }}>Cancel</button></div>
  </form>;
}

function Assessments({ s, save, dirty, course, grade, openWorkload, openProgress, selectedId, onClearHighlight }: EditorProps & {
  course: Course; grade: (id: string) => void; openWorkload: (id: string) => void; openProgress: (id: string) => void; selectedId?: string; onClearHighlight?: () => void;
}) {
  const [draft, setDraft] = useState<Partial<Omit<Assessment,'estimatedStudyMinutes'|'planningKind'|'preparationDays'>> & {estimatedStudyMinutes?:number|null;planningKind?:Assessment['planningKind']|null;preparationDays?:number|null}>();
  const [showIncomplete, setShowIncomplete] = useState(false);
  const [showGroups, setShowGroups] = useState(false);
  const draftPrior=draft?.id?s.assessments.find(a=>a.id===draft.id):{title:'',dueDate:s.today,weightPercent:10};
  const values=(item:typeof draft)=>item&&JSON.stringify([item.title?.trim(),item.dueDate,item.weightPercent,item.estimatedStudyMinutes??null,item.planningKind??null,item.preparationDays??null,item.deadlineStatus==='tentative']);
  const changed=!!draft&&values(draft)!==values(draftPrior);
  useEffect(()=>{dirty(changed,'assessment-draft');},[changed]);
  useEffect(() => {
    if (!selectedId || !onClearHighlight) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClearHighlight();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, onClearHighlight]);
  const groups = assessmentGroups(s, course.id);
  const assessments = s.assessments.filter(a => a.courseId === course.id && !assessmentGroupId(a, groups))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const unweighted = (s.academicActivities || []).filter(a => a.courseId === course.id && a.kind === 'assessment' && !a.aggregate && !assessmentGroupId(a, groups));
  return <div id="course-assignments">
    <div className="section-heading"><h3>Assessments</h3><button disabled={!!draft} onClick={() => setDraft({
      courseId: course.id, title: '', dueDate: s.today, weightPercent: 10
    })}>Add assessment</button></div>
    {draft && <form id="assessment-draft" className="edit-form" onSubmit={async event => {
      event.preventDefault();
      const prior = s.assessments.find(a => a.id === draft.id);
      if (prior && prior.dueDate !== draft.dueDate && !window.confirm('Change the deadline from ' + monthDay(prior.dueDate) + ' to ' + monthDay(draft.dueDate!) + '?')) return;
      try {
        await save(() => services.saveAssessment({...draft,title:draft.title?.trim()} as Parameters<typeof services.saveAssessment>[0]));
        dirty(false, 'assessment-draft');
        setDraft(undefined);
      } catch {}
    }}>
      <label>Title<input required value={draft.title} onChange={event => setDraft({...draft, title: event.target.value})}/></label>
      <div className="form-grid">
        <label>Deadline<WorkspaceDateField required type="date" min={s.semester.start} max={s.semester.end} value={draft.dueDate}
          onChange={event => setDraft({...draft, dueDate: event.target.value})}/></label>
        <label><input type="checkbox" checked={draft.deadlineStatus==='tentative'} onChange={event=>setDraft({...draft,deadlineStatus:event.target.checked?'tentative':'stated'})}/>Tentative deadline</label>
        <label>Weight (%)<input required type="number" min={0} max={100} step="any" value={draft.weightPercent}
          onChange={event => setDraft({...draft, weightPercent: Number(event.target.value)})}/></label>
        <label>Estimated effort (minutes)<input type="number" min={0} max={10080} value={draft.estimatedStudyMinutes ?? ''}
          placeholder="Automatic estimate" onChange={event => setDraft({...draft,estimatedStudyMinutes:event.target.value === '' ? null : Number(event.target.value)})}/></label>
      </div>
      <details className="workspace-disclosure" open={draft.planningKind != null || draft.preparationDays != null || undefined}>
        <summary>Planning for this assessment</summary>
        <label>Assessment type<select value={draft.planningKind ?? ''} onChange={event=>setDraft({...draft,
          planningKind:(event.currentTarget.value || null) as typeof draft.planningKind})}>
          <option value="">Automatic</option>
          {Object.entries(assessmentKindLabels).map(([kind,label])=><option key={kind} value={kind}>{label}</option>)}
        </select></label>
        {assessmentKind({...draft,title:draft.title ?? '',planningKind:draft.planningKind ?? undefined}) !== 'assignment' &&
          <label>Preparation lead time (days)<input type="number" min={1} max={42} placeholder="Use my planning preference"
            value={draft.preparationDays ?? ''} onChange={event=>setDraft({...draft,
              preparationDays:event.currentTarget.value === '' ? null : event.currentTarget.valueAsNumber})}/></label>}
      </details>
      <div className="form-actions"><button>Save assessment</button><button type="button" className="secondary"
        onClick={() => { dirty(false, 'assessment-draft'); setDraft(undefined); }}>Cancel</button></div>
    </form>}
    {!assessments.length && !unweighted.length && !groups.length && <p>No assessments saved.</p>}
    {assessments.map(a => {
      const highlighted = a.id === selectedId;
      return <div className={'session' + (highlighted ? ' highlighted-row' : '')} key={a.id}
        onClick={highlighted && onClearHighlight ? event => {
          if (!(event.target as HTMLElement).closest('button, details, summary, a, input')) onClearHighlight();
        } : undefined}>
        <div><strong>{a.title}</strong><p>{monthDay(a.dueDate)}{a.deadlineStatus==='tentative'&&' (tentative)'} · {a.weightPercent}% of course grade{a.gradePercent !== null && ' · Grade ' + a.gradePercent + '%'}</p></div>
        <div className="form-actions">
          {highlighted && onClearHighlight && <button type="button" className="text-button" aria-label="Clear highlight" onClick={onClearHighlight}>Clear</button>}
          {a.gradePercent === null && <button className="secondary" disabled={!!draft} onClick={() => openProgress(a.id)}>Update progress</button>}
          <GradeButton assessment={a} open={grade}/>
          <details className="event-options assessment-options">
            <summary>Details</summary>
            {a.gradePercent === null && <button className="text-button" disabled={!!draft} onClick={() => openWorkload(a.id)}>Workload</button>}
            <button className="text-button" disabled={!!draft} onClick={() => { if (highlighted) onClearHighlight?.(); setDraft(a); }}>Edit details</button>
          </details>
        </div>
      </div>;
    })}
    {!unweighted.length && !showIncomplete && <button type="button" className="text-button" onClick={() => setShowIncomplete(true)}>Add assessment with missing details</button>}
    {(unweighted.length > 0 || showIncomplete) &&
      <AcademicActivities s={s} save={save} dirty={dirty} forCourse={course.id} assessments openWorkload={openWorkload} selectedId={selectedId} onClearHighlight={onClearHighlight}/>
    }
    {!groups.length && !showGroups && <button type="button" className="text-button" onClick={() => setShowGroups(true)}>Add an assessment group</button>}
    {(groups.length > 0 || showGroups) &&
      <AssessmentGroups s={s} save={save} dirty={dirty} courseId={course.id} grade={grade} openWorkload={openWorkload} editAssessment={row => {
        setDraft(row); document.getElementById('course-assignments')?.scrollIntoView({ block: 'start' });
      }}/>
    }
  </div>;
}
