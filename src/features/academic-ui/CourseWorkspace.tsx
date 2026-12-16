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

const sections = ['Assessments', 'Timetable', 'Documents', 'Course info', 'Study target'] as const;
export type CourseSection = typeof sections[number];
export type CourseSelection = { id: string; section: CourseSection; assessmentId?: string; adding?: boolean };

export function CourseWorkspace({ selection, select, grade, openWorkload, openTimetableImport, ...editor }: EditorProps & {
  selection: CourseSelection; select: (selection: CourseSelection) => void; grade: (id: string) => void; openWorkload: (id: string) => void;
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
    {!course && !selection.adding && <p className="empty-line">Upload your syllabi or add a course manually to get started.</p>}
    <div className="course-workspace">
      {s.courses.length > 0 && <nav aria-label="Your courses" className="course-nav">
        {s.courses.map(item => <button key={item.id} className="text-button" aria-current={!selection.adding && course?.id === item.id ? 'page' : undefined}
          onClick={() => select({ id: item.id, section: 'Assessments' })}>
          <span className="course-mark" style={{ background: item.color }} aria-hidden="true"/>
          <span><strong>{item.code}</strong><small>{item.name}</small></span>
        </button>)}
      </nav>}
      {selection.adding ? <div className="course-detail">
        <h2>New course</h2>
        <CourseForm key="new" {...editor} done={id => select({ id, section: 'Timetable' })}
          cancel={() => select({ id: course?.id || '', section: 'Assessments' })}/>
      </div> : course && <div className="course-detail">
        <h2>{course.name} <small>{course.code}</small></h2>
        <nav className="workspace-tabs" aria-label={course.code + ' sections'}>
          {sections.map(section => <button key={section} className="text-button" aria-current={selection.section === section ? 'page' : undefined}
            onClick={() => select({ id: course.id, section })}>
            {section}{section === 'Timetable' && timetableNeedsTimes(s, course.id) && <span className="needs-attention-tag">(Needs times)</span>}
          </button>)}
        </nav>
        <div key={course.id + selection.section}>
          {selection.section === 'Assessments' && <Assessments {...editor} course={course} grade={grade} openWorkload={openWorkload} selectedId={selection.assessmentId}/>}
          {selection.section === 'Timetable' && <>
            <CourseTimetable {...editor} course={course}/>
            <details className="workspace-disclosure"><summary>Class cancellations and breaks</summary><TeachingExceptions {...editor} courseId={course.id}/></details>
            <details className="workspace-disclosure"><summary>Office hours, optional sessions and other course items</summary><AcademicActivities {...editor} forCourse={course.id}/></details>
          </>}
          {selection.section === 'Documents' && <Documents {...editor} forCourse={course.id}/>}
          {selection.section === 'Course info' && <CourseInfo {...editor} course={course}/>}
          {selection.section === 'Study target' && (goal ? <StudyTarget goal={goal} save={editor.save} dirty={editor.dirty}/> : <p>No study target is set for this course.</p>)}
        </div>
      </div>}
    </div>
  </section>;
}

function CourseInfo({ course, ...editor }: EditorProps & { course: Course }) {
  const [editing, setEditing] = useState(false);
  const people = editableContacts(course.details);
  const statedHours = (contactId: string) => [...new Set(editor.s.academicActivities?.filter(activity =>
    activity.kind === 'officeHours' && activity.courseId === course.id && activity.contactId === contactId &&
    !activity.schedule && !activity.appointmentOnly).flatMap(activity => {
      const source = activity.evidence?.[0]?.text.trim();
      return source && /^(?:office|consultation|student) hours\s*[:–-]?\s*\S/i.test(source)
        ? [source.replace(/\s+/g, ' ')] : [];
    }))];
  return editing ? <CourseForm {...editor} course={course} done={() => setEditing(false)} cancel={() => setEditing(false)}/> : <>
    <div className="section-heading"><h3>Details</h3><button className="secondary" onClick={() => setEditing(true)}>Edit course</button></div>
    <p>{[deliveryLabel(course.details?.delivery), course.details?.section, course.details?.location].filter(Boolean).join(' · ') || 'No classroom details saved.'}</p>
    <h3>Contacts</h3>
    {people.length ? <ul className="contact-list">{people.map(person => <li key={person.id}>
      <strong>{person.name || person.email || 'Course contact'}</strong>
      {person.name && person.email && <a href={'mailto:' + person.email}>{person.email}</a>}
      {(person.office || person.other) && <span>{[person.office, person.other].filter(Boolean).join(' · ')}</span>}
      {statedHours(person.id).map(hours => <span key={hours}>{hours}</span>)}
    </li>)}</ul> : <p>No contacts saved.</p>}
  </>;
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

function Assessments({ s, save, dirty, course, grade, openWorkload, selectedId }: EditorProps & { course: Course; grade: (id: string) => void; openWorkload: (id: string) => void; selectedId?: string }) {
  const [draft, setDraft] = useState<Partial<Omit<Assessment,'estimatedStudyMinutes'|'planningKind'|'preparationDays'>> & {estimatedStudyMinutes?:number|null;planningKind?:Assessment['planningKind']|null;preparationDays?:number|null}>();
  const draftPrior=draft?.id?s.assessments.find(a=>a.id===draft.id):{title:'',dueDate:s.today,weightPercent:10};
  const values=(item:typeof draft)=>item&&JSON.stringify([item.title?.trim(),item.dueDate,item.weightPercent,item.estimatedStudyMinutes??null,item.planningKind??null,item.preparationDays??null,item.deadlineStatus==='tentative']);
  const changed=!!draft&&values(draft)!==values(draftPrior);
  useEffect(()=>{dirty(changed,'assessment-draft');},[changed]);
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
        <label>Deadline<input required type="date" min={s.semester.start} max={s.semester.end} value={draft.dueDate}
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
    {assessments.map(a => <div className={'session' + (a.id === selectedId ? ' highlighted-row' : '')} key={a.id}>
      <div><strong>{a.title}</strong><p>{monthDay(a.dueDate)}{a.deadlineStatus==='tentative'&&' (tentative)'} · {a.weightPercent}% of course grade{a.gradePercent !== null && ' · Grade ' + a.gradePercent + '%'}</p></div>
      <GradeButton assessment={a} open={grade}/>
      {a.gradePercent === null && <button className="text-button" disabled={!!draft} onClick={() => openWorkload(a.id)}>Workload</button>}
      <button className="text-button" disabled={!!draft} onClick={() => setDraft(a)}>Edit details</button>
    </div>)}
    <details className="workspace-disclosure"><summary>Items awaiting dates or weights{unweighted.length > 0 ? ` (${unweighted.length})` : ''}</summary>
      <AcademicActivities s={s} save={save} dirty={dirty} forCourse={course.id} assessments openWorkload={openWorkload}/>
    </details>
    <details className="workspace-disclosure"><summary>Assessment groups and requirements{groups.length > 0 ? ` (${groups.length})` : ''}</summary>
      <AssessmentGroups s={s} save={save} dirty={dirty} courseId={course.id} grade={grade} openWorkload={openWorkload} editAssessment={row => {
        setDraft(row); document.getElementById('course-assignments')?.scrollIntoView({ block: 'start' });
      }}/>
    </details>
  </div>;
}
