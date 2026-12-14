import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import type { Assessment, StudentContext } from '../../../shared/types';
import { defaultStudyWorkload } from '../../../shared/studyWorkload';
import { services } from '../../api';
import { calendarEntries, type CalendarEntry, type CalendarType } from './calendarLayout';
import { EntryRow } from './Planner';
import { longDate, monthDay, shortDate } from './workspaceDates';
import { GradeButton, type Workflow } from './CommandCentre';
import { Profile, SemesterDetails, type EditorProps } from './Editors';
import { WorkloadSummary } from './Workload';
import { TeachingExceptions } from './TeachingExceptions';

const primaryTypes = new Set<CalendarType>(['study', 'class', 'work', 'personal']);
export function Today({ s, selectEntry, openWorkflow, goCalendar, addCourse, editAvailability }: {
  s: StudentContext; selectEntry: (entry: CalendarEntry) => void; openWorkflow: (action: Workflow) => void;
  goCalendar: () => void; addCourse: () => void; editAvailability: () => void;
}) {
  const [all, setAll] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [moreRecommendations, setMoreRecommendations] = useState(false);
  const today = calendarEntries(s, s.today, primaryTypes);
  const recommendations = today.filter(item => item.type === 'study' && !item.block && !item.result)
    .sort((a,b) => Number(a.studyKind === 'review') - Number(b.studyKind === 'review'));
  const appointments = today.filter(item => item.type !== 'study' || !!item.block);
  const previouslyPostponed = s.sessions.find(item => item.mode === 'flexible' && item.date >= s.today &&
    item.status === 'planned' && !!item.assessmentId && (item.postponements ?? 0) >= 2);
  const deadlines = academicDeadlines(s).filter(item => item.dueDate >= s.today && item.gradePercent === null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.start || '').localeCompare(b.start || ''));
  const pending = s.proposals.at(-1)?.status === 'pending';
  const lastApplied = s.proposals.filter(item => item.status === 'applied' && (item.changes.length || item.commitmentChange)).at(-1);
  const plan = s.sessions.filter(item => item.date === s.today && item.status === 'planned').reduce((minutes, item) => minutes + item.durationMinutes, 0);
  const logged = s.logs.filter(item => item.date === s.today).reduce((minutes, item) => minutes + item.actualMinutes, 0);
  const unreported = s.sessions.filter(item => item.date < s.today && item.status === 'planned' && (item.mode === 'timed' || item.assessmentId)).length;
  const briefing = useQuery({
    queryKey: ['briefing', s.semester.id, s.revision, s.today],
    queryFn: () => services.getDailyBriefing({ date: s.today }), enabled: briefingOpen
  });
  const code = (id?: string) => s.courses.find(course => course.id === id)?.code;
  return <section className="workspace-page today-page">
    <div className="page-heading"><div><h1 tabIndex={-1}>Today</h1><p>{longDate(s.today)}</p></div>
      <div className="form-actions"><button className="secondary" onClick={() => openWorkflow({ view: 'check-in' })}>Daily check-in</button>
        <button onClick={() => openWorkflow({ view: 'log' })}>Report study</button></div>
    </div>
    {pending && <div className="schedule-notice"><div><strong>Suggested calendar changes</strong><p>Review what would move before applying.</p></div>
      <button className="secondary" onClick={() => openWorkflow({ view: 'review' })}>Review changes</button></div>}
    {s.profile.workSchedule?.reminderOn && s.today>=s.profile.workSchedule.reminderOn && <div className="schedule-notice">
      <div><strong>Expecting new work shifts?</strong><p>Once your shifts are entered, update the dates in Settings.</p></div>
      <div className="form-actions"><button className="secondary" onClick={()=>openWorkflow({view:'commitments',start:{category:'work',date:s.today}})}>Add a shift</button>
        <button className="text-button" onClick={editAvailability}>Update reminder</button></div>
    </div>}
    {s.legacyStudyPlan && !pending && <div className="schedule-notice">
      <div><strong>Review your study plan</strong><p>New plans use the weekly budget and protected time in Settings.</p></div>
      <button className="secondary" onClick={() => openWorkflow({ view: 'plan' })}>Preview updated plan</button>
    </div>}
    {!s.courses.length && <div className="schedule-notice"><p>Add a course to see deadlines and plan study.</p><button onClick={addCourse}>Add a course</button></div>}
    {s.courses.length > 0 && !s.sessions.length && !pending && !s.profile.studyPlanning && <div className="schedule-notice">
      <div><strong>Set up your study plan</strong><p>Add your classes and the hours you can study.</p></div>
      <div className="form-actions"><button className="secondary" onClick={editAvailability}>Edit availability</button>
        <button onClick={() => openWorkflow({ view: 'plan' })}>Create study plan</button></div>
    </div>}
    {s.courses.length>0 && <WorkloadSummary s={s} edit={id=>openWorkflow({view:'workload',id})}/>}
    <div className="today-columns">
      <section className="workspace-section">
        <div className="section-heading"><h2>On your calendar</h2><button className="text-button" onClick={goCalendar}>Open calendar →</button></div>
        {appointments.length ? appointments.map(entry => <EntryRow key={entry.type + entry.id} entry={entry}
          code={code(entry.courseId)} open={() => selectEntry(entry)}/>) : <p>Your calendar is open today.</p>}
        {!!recommendations.length && <div className="today-recommendations">
          <div className="section-heading"><h2>Suggested for today</h2><span className="quiet">{recommendations.reduce((sum,entry)=>sum+(entry.duration ?? 0),0)} min</span></div>
          {(moreRecommendations ? recommendations : recommendations.slice(0,3)).map(entry => <EntryRow key={entry.id} entry={entry}
            code={code(entry.courseId)} open={() => selectEntry(entry)}/>)}
          {recommendations.length > 3 && <button className="text-button" aria-expanded={moreRecommendations}
            onClick={()=>setMoreRecommendations(!moreRecommendations)}>{moreRecommendations ? 'Show fewer suggestions' : 'Show all suggestions'}</button>}
        </div>}
        {previouslyPostponed && <p className="schedule-hint">{previouslyPostponed.title} has moved {previouslyPostponed.postponements} times. Would a smaller next step help?
          <button className="text-button" onClick={()=>openWorkflow({view:'workload',id:previouslyPostponed.assessmentId})}>Review remaining work</button>
        </p>}
        {logged > 0 && <p className="day-summary">{logged} min reported today{plan > 0 && ' · ' + plan + ' min planned'}</p>}
        {unreported > 0 && <button className="text-button under-list" onClick={() => openWorkflow({ view: 'log' })}>Report past study ({unreported})</button>}
        <details className="workspace-disclosure" onToggle={event => setBriefingOpen(event.currentTarget.open)}>
          <summary>Daily briefing</summary>
          {briefing.isPending && <p role="status">Loading briefing…</p>}
          {briefing.isError && <p role="alert">{briefing.error.message} <button className="text-button" onClick={() => void briefing.refetch()}>Retry</button></p>}
          {briefing.data && <p>{briefing.data.text}</p>}
        </details>
      </section>
      <section className="workspace-section deadlines-section">
        <div className="section-heading"><h2>Next deadlines</h2></div>
        {!deadlines.length && <p>No upcoming deadlines.</p>}
        {(all ? deadlines : deadlines.slice(0, 5)).map(item => <button className="deadline-row" key={item.id} onClick={() => selectEntry({
          id: item.id, date: item.dueDate, title: item.title, courseId: item.courseId, type: 'deadline', label: item.deadlineStatus==='tentative'?'Tentative deadline':'Deadline'
        })}>
          <span><strong>{item.title}</strong><small>{code(item.courseId)}{item.deadlineStatus==='tentative'&&' · Tentative'}{item.weightPercent !== null && ' · ' + item.weightPercent + '%'}</small></span>
          <time dateTime={item.dueDate}>{item.dueDate === s.today ? 'Today' : monthDay(item.dueDate)}</time>
        </button>)}
        {deadlines.length > 5 && <button className="text-button under-list" onClick={() => setAll(!all)}>{all ? 'Show fewer deadlines' : 'Show all deadlines'}</button>}
        {lastApplied && lastApplied.changes.some(change=> change.before?.mode === 'timed' || change.after?.mode === 'timed') && <div className="workspace-disclosure"><button className="text-button" onClick={() =>
          openWorkflow({ view: 'review', id: lastApplied.id })}>View last calendar update</button></div>}
      </section>
    </div>
  </section>;
}

export function Progress({ s, grade, report, openCourse }: {
  s: StudentContext; grade: (id?: string) => void; report: () => void; openCourse: (id: string) => void;
}) {
  const monday = calendarDay(s.today, 1 - calendarWeekday(s.today));
  const weeklyLogs = s.logs.filter(log => log.date >= monday && log.date <= s.today);
  const reportedMinutes = weeklyLogs.reduce((minutes,log)=>minutes+log.actualMinutes,0);
  const finished = weeklyLogs.filter(log=>log.outcome==='finished');
  const bySession = new Map(s.sessions.map(session=>[session.id,session]));
  const [allGrades,setAllGrades] = useState(false);
  const pastAssessments = s.assessments.filter(item => item.dueDate <= s.today && item.gradePercent === null)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const grades = (courseId: string): Assessment[] => s.assessments.filter(a => a.courseId === courseId && a.gradePercent !== null)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const flexible = useQuery({ queryKey: ['progress', s.semester.id, s.revision], queryFn: () => services.getAcademicProgress({}) });
  return <section className="workspace-page progress-page">
    <div className="page-heading"><h1 tabIndex={-1}>Progress</h1><div className="form-actions">
      <button className="secondary" onClick={report}>Report study</button><button onClick={() => grade()}>Record a grade</button>
    </div></div>
    <div className="today-columns">
      <section className="workspace-section"><h2>Study this week</h2>
        <p className="day-summary">{reportedMinutes > 0 ? reportedMinutes + ' min reported since ' + shortDate(monday)
          : 'No study reports this week.'}</p>
        {finished.length > 0 && <ul className="progress-finished">{finished.map(log=>{
          const session=bySession.get(log.sessionId);
          return session && <li key={log.id}>{session.title}</li>;
        })}</ul>}
        {s.courses.length > 0 && <details className="workspace-disclosure">
          <summary>Study by course and weekly limits</summary>
          <p className="day-summary">{(s.profile.studyWorkload ?? defaultStudyWorkload).weeklyMinutes} min weekly limit</p>
        {s.courses.map(course => {
          const goal = s.goals.find(item => item.courseId === course.id);
          const minutes = weeklyLogs.filter(log => bySession.get(log.sessionId)?.courseId === course.id).reduce((total, log) => total + log.actualMinutes, 0);
          return <div className="session progress-row" key={course.id}><div><strong>{course.code}</strong>
            <p>{minutes} min reported{goal && ' · ' + goal.weeklyMinutes + ' min optional review preference'}</p>
            {goal && goal.weeklyMinutes > 0 && <progress aria-label={course.code + ' weekly study target'} max={goal.weeklyMinutes} value={Math.min(minutes, goal.weeklyMinutes)}/>}
          </div><button className="text-button" onClick={() => openCourse(course.id)}>Study target</button></div>;
        })}
        </details>}
        {!s.courses.length && <p>Add a course to track study.</p>}
      </section>
      <section className="workspace-section"><h2>Grades</h2>
        {(allGrades?pastAssessments:pastAssessments.slice(0,3)).map(a => <div className="session" key={a.id}><div><strong>{a.title}</strong>
          <p>{s.courses.find(course => course.id === a.courseId)?.code} · {monthDay(a.dueDate)}</p></div>
          <GradeButton assessment={a} open={grade}/>
        </div>)}
        {pastAssessments.length>3&&<button className="text-button" aria-expanded={allGrades}
          onClick={()=>setAllGrades(!allGrades)}>{allGrades?'Show fewer grade entries':'Show all grade entries'}</button>}
        {s.courses.map(course => {
          const assessed = grades(course.id);
          const weighted = !course.details?.gradingMode || course.details.gradingMode === 'weighted';
          return <details className="workspace-disclosure" key={course.id}>
            <summary>{course.code} · {weighted && (assessed.length > 0 || course.currentGrade > 0) ? course.currentGrade + '% current' :
              weighted ? 'No grades yet' : course.details?.gradingMode === 'passFail' ? 'Pass/fail' : 'Alternative grading'}</summary>
            {assessed.map(a => <div className="session" key={a.id}><div><strong>{a.title}</strong><p>{a.gradePercent}%</p></div>
              <GradeButton assessment={a} open={grade}/></div>)}
            {!assessed.length && <p>No assessment grades recorded.</p>}
          </details>;
        })}
      </section>
    </div>
    {!!flexible.data?.flexibleAssessments?.length && <section className="workspace-section"><h2>Course requirements</h2>
      {flexible.data.flexibleAssessments.map(item => {
        const activity = s.academicActivities?.find(a => a.id === item.id);
        return <div className="session" key={item.id}><div><strong>{activity?.title}</strong>
          <p>{item.completed} completed{item.required !== undefined && ' of ' + item.required}{item.before && ' · ' +
            item.completedBefore + ' of ' + item.requiredBefore + ' by ' + monthDay(item.before)}</p></div></div>;
      })}
    </section>}
  </section>;
}

export function Settings({ editor, createSemester }: { editor: EditorProps; createSemester: (name: string, start: string, end: string) => void }) {
  return <section className="workspace-page settings-page">
    <div className="page-heading"><h1 tabIndex={-1}>Settings</h1></div>
    <div className="workspace-section appearance-setting">
      <label>Appearance
        <select defaultValue={document.documentElement.dataset.appearance} onChange={event => {
          const preference = event.currentTarget.value;
          document.documentElement.dataset.appearance = preference;
          // The head script reads this before the first paint.
          try { localStorage.setItem('motion-appearance', preference); } catch {}
        }}>
          <option value="light">Light</option>
          <option value="dark">Dark</option>
          <option value="system">System</option>
        </select>
      </label>
    </div>
    <Profile {...editor}/>
    <details className="workspace-disclosure"><summary>Semester dates and breaks</summary>
      <SemesterDetails {...editor}/>
      <TeachingExceptions {...editor}/>
      <details><summary>New semester</summary>
        <form className="edit-form" onSubmit={event => {
          event.preventDefault();
          const form = new FormData(event.currentTarget);
          createSemester(String(form.get('label')), String(form.get('start')), String(form.get('end')));
        }}>
          <label>Name<input name="label" maxLength={80} required placeholder="Winter 2027"/></label>
          <div className="form-grid"><label>First day<input name="start" type="date" required/></label>
            <label>Last day<input name="end" type="date" required/></label></div>
          <button>Create semester</button>
        </form>
      </details>
    </details>
  </section>;
}
