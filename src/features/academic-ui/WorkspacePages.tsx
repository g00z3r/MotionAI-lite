import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useState } from 'react';
import { SemesterSetupFields, selectedSchoolDates } from './SemesterSetupFields';
import { displayCourseCode, importedCourseCode } from '../../../shared/courseIdentity';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import type { Assessment, StudentContext, StudySession } from '../../../shared/types';
import { defaultStudyWorkload, todaySuggestionsEnabled } from '../../../shared/studyWorkload';
import { services } from '../../api';
import { calendarEntries, type CalendarEntry, type CalendarType } from './calendarLayout';
import { EntryRow, type StudyBlockStart } from './Planner';
import type { ChangeSelection } from './ProvisionalChangeMenu';
import { clockLabel, dateInput, longDate, monthDay, shortDate, timestamp } from './workspaceDates';
import { resolveClock, simulatedTimestampForDate } from '../../../shared/clock';
import { AI_ASSIST_PROVIDERS, type AiAssistProviderId, type AiAssistPublicConfig } from '../../../shared/aiAssist';
import { evaluateCourseGrade } from '../../../shared/gradingEngine';
import { GradeButton, type Workflow } from './CommandCentre';
import { Profile, SemesterDetails, type EditorProps } from './Editors';
import { WorkloadSummary } from './Workload';
import { TeachingExceptions } from './TeachingExceptions';
import { applyPalette, applyTheme, paletteOptions, resolveStoredPalette, resolveStoredTheme, themeOptions, type PaletteChoice, type ThemeChoice } from './theme';
import { motionDesktop } from './desktop';
import { LearningGuidanceSection, focusBySession, useLearningGuidance } from './LearningGuidance';
import type { Save } from './CommandCentre';
import { GradeFollowUps } from './GradeFollowUps';
import { ClockPlayback } from './ClockPlayback';
import { CalendarIntegration } from './CalendarIntegration';
import { ClassUpdates, LmsIntegration } from './LmsIntegration';

const primaryTypes = new Set<CalendarType>(['study', 'class', 'work', 'personal']);

const durationLabel = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
};

export function Today({
  s, selectEntry, openWorkflow, goCalendar, startOnboarding, addCourseManual, editAvailability,
  confirmStudy, changeStudy, dismissStudy, justConfirmedId, addStudyBlock, save, previews = [], busy = false, openConnections, openAssessment
}: {
  s: StudentContext;
  selectEntry: (entry: CalendarEntry) => void;
  openWorkflow: (action: Workflow) => void;
  goCalendar: () => void;
  startOnboarding: () => void;
  addCourseManual: () => void;
  editAvailability: () => void;
  confirmStudy?: (id: string) => void;
  changeStudy?: (id: string, selection: ChangeSelection) => void;
  dismissStudy?: (id: string) => void;
  justConfirmedId?: string | null;
  addStudyBlock?: (start: StudyBlockStart) => void;
  save?: Save;
  previews?: StudySession[];
  openConnections?: (tab?: 'updates') => void;
  openAssessment?: (courseId: string, assessmentId: string) => void;
  busy?: boolean;
}) {
  const [all, setAll] = useState(false);
  const [moreRecommendations, setMoreRecommendations] = useState(false);
  const today = calendarEntries(s, s.today, primaryTypes, previews);
  const actionableThrough = calendarDay(s.today, 13);
  const actionableIds = new Set(academicDeadlines(s).filter(item => item.dueDate <= actionableThrough).map(item => item.id));
  const suggestedAssessments = new Map(s.sessions.map(session => [session.id, session.assessmentId]));
  const recommendations = today.filter(item => {
    const assessmentId = suggestedAssessments.get(item.id);
    return item.type === 'study' && !item.block && !item.result && (!assessmentId || actionableIds.has(assessmentId));
  })
    .sort((a, b) => Number(a.studyKind === 'review') - Number(b.studyKind === 'review'));
  const appointments = today.filter(item => item.type !== 'study' || !!item.block);
  const minutesNow = resolveClock(s.profile.timezone, s.clock).minutes;
  const nextMeeting = appointments.filter(item => item.block && item.block.start > minutesNow)
    .sort((a, b) => a.block!.start - b.block!.start)[0]?.block;
  const openUntil = nextMeeting && nextMeeting.start - minutesNow >= 60 &&
    !appointments.some(item => item.allDay || item.block && item.block.start <= minutesNow && item.block.end > minutesNow)
    ? clockLabel(nextMeeting.start) : undefined;
  const startingPlan = !s.availability.length && !s.profile.studyPlanning?.availabilityConfirmed &&
    (!s.profile.studyPlanning || s.profile.studyPlanning.mode === 'timed');
  const showUnscheduledList = (startingPlan || todaySuggestionsEnabled(s.profile.studyPlanning)) &&
    s.courses.length > 0 && s.today >= s.semester.start && s.today <= s.semester.end;
  const scheduledAssessmentIdsToday = new Set(
    [...s.sessions, ...previews].filter(item => item.date === s.today && item.status !== 'missed' && item.assessmentId).map(item => item.assessmentId!)
  );
  const unscheduledRecs = useQuery({
    queryKey: ['today-unscheduled-recs', s.semester.id, s.revision, s.today],
    queryFn: () => services.getBlockRecommendations({ date: s.today, durationMinutes: s.profile.preferredSessionMinutes }),
    enabled: showUnscheduledList
  });
  const extraSuggestions = (unscheduledRecs.data ?? []).filter(
    rec => !!rec.assessmentId && actionableIds.has(rec.assessmentId) && !scheduledAssessmentIdsToday.has(rec.assessmentId)
  );
  const previouslyPostponed = s.sessions.find(item => item.mode === 'flexible' && item.date >= s.today &&
    item.status === 'planned' && !!item.assessmentId && (item.postponements ?? 0) >= 2);
  const deadlines = academicDeadlines(s).filter(item => item.dueDate >= s.today && item.gradePercent === null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.start || '').localeCompare(b.start || ''));
  const nearDeadlines = deadlines.filter(item => item.dueDate <= calendarDay(s.today, 13));
  const pending = s.proposals.at(-1)?.status === 'pending';
  const lastApplied = s.proposals.filter(item => item.status === 'applied' && (item.changes.length || item.commitmentChange)).at(-1);
  const plan = s.sessions.filter(item => item.date === s.today && item.status === 'planned').reduce((minutes, item) => minutes + item.durationMinutes, 0);
  const logged = s.logs.filter(item => item.date === s.today).reduce((minutes, item) => minutes + item.actualMinutes, 0);
  const code = (id?: string) => {
    const course = s.courses.find(row => row.id === id);
    return course && (importedCourseCode(course.code, course.name) ?? course.code);
  };
  const guidance = useLearningGuidance(s);
  const focus = focusBySession(guidance.data?.items);
  const watchStatus = useQuery({
    queryKey: ['lms-watches', s.semester.id], queryFn: () => services.listLmsWatches({}),
    enabled: !!s.courses.length, refetchInterval: 30_000
  });
  const updatesPending = watchStatus.data?.some(watch => !!watch.reviewId);

  // Empty semester view when user explicitly skipped onboarding
  if (!s.courses.length) {
    return <section className="workspace-page today-page">
      <div className="page-heading">
        <div><h1 tabIndex={-1}>Today</h1><p>{longDate(s.today)} · {s.semester.label}</p></div>
      </div>
      <div className="workspace-section">
        <h2>Ready to set up {s.semester.label}?</h2>
        <p className="settings-lead">
          Upload your course syllabi to bring in your classes and deadlines, or add a course manually.
        </p>
        <div className="form-actions">
          <button onClick={startOnboarding}>Upload syllabi</button>
          <button className="secondary" onClick={addCourseManual}>Add a course manually</button>
          <button className="text-button" onClick={goCalendar}>Open calendar</button>
        </div>
      </div>
    </section>;
  }

  // Show at most one high-priority contextual notice above the fold.
  const showShiftReminder = !pending && !!(s.profile.workSchedule?.reminderOn && s.today >= s.profile.workSchedule.reminderOn);

  return <section className="workspace-page today-page">
    <div className="page-heading">
      <div><h1 tabIndex={-1}>Today</h1><p>{longDate(s.today)}</p></div>
      {deadlines.length > 0 && <button className="secondary" onClick={() => openWorkflow({ view: 'progress' })}>Update progress</button>}
    </div>

    {pending && <div className="schedule-notice">
      <div><strong>Suggested calendar changes</strong><p>Review what would move before anything changes.</p></div>
      <button className="secondary" onClick={() => openWorkflow({ view: 'review' })}>Review changes</button>
    </div>}

    {showShiftReminder && <div className="schedule-notice">
      <div><strong>Expecting new work shifts?</strong><p>Add your upcoming shifts, then update the reminder date in Settings.</p></div>
      <div className="form-actions">
        <button className="secondary" onClick={() => openWorkflow({ view: 'commitments', start: { category: 'work', date: s.today } })}>Add a shift</button>
        <button className="text-button" onClick={editAvailability}>Update reminder</button>
      </div>
    </div>}

    <div className="today-columns">
      <section className="workspace-section today-schedule" aria-labelledby="today-schedule-heading">
        <div className="section-heading">
          <h2 id="today-schedule-heading">On your calendar</h2>
          <button className="text-button inline-navigation" onClick={goCalendar}>
            Open calendar <span className="disclosure-chevron" aria-hidden="true"/>
          </button>
        </div>
        {openUntil && <p className="open-time-note">Open time until {openUntil}</p>}
        {appointments.length
          ? appointments.map(entry => (
              <EntryRow
                key={entry.type + entry.id}
                entry={entry}
                code={code(entry.courseId)}
                open={() => selectEntry(entry)}
                s={s}
                confirmStudy={confirmStudy}
                changeStudy={changeStudy}
                dismissStudy={dismissStudy}
                justConfirmedId={justConfirmedId}
                focus={entry.type === 'study' ? focus.get(entry.id) : undefined}
              />
            ))
          : <p className="quiet">Your calendar is clear today.</p>}

        {(recommendations.length > 0 || (showUnscheduledList && extraSuggestions.length > 0)) && <div className="today-recommendations">
          <div className="section-heading">
            <h2>Suggested for today</h2>
            {recommendations.length > 0 && (
              <span className="quiet">{durationLabel(recommendations.reduce((sum, entry) => sum + (entry.duration ?? 0), 0))}</span>
            )}
          </div>
          {(moreRecommendations ? recommendations : recommendations.slice(0, 3)).map(entry => (
            <EntryRow key={entry.id} entry={entry} code={code(entry.courseId)} open={() => selectEntry(entry)} focus={focus.get(entry.id)}/>
          ))}
          {recommendations.length > 3 && (
            <button className="text-button" aria-expanded={moreRecommendations} onClick={() => setMoreRecommendations(!moreRecommendations)}>
              {moreRecommendations ? 'Show fewer suggestions' : `Show all ${recommendations.length} suggestions`}
            </button>
          )}
          {showUnscheduledList && recommendations.length === 0 && extraSuggestions.slice(0, 4).map(rec => (
            <div className="session today-unscheduled-row" key={rec.courseId + ':' + (rec.assessmentId || 'course')}>
              <div>
                <strong>{code(rec.courseId)} · {rec.title}</strong>
                <p>{rec.reason} · ~{durationLabel(rec.suggestedMinutes)}</p>
              </div>
              <div className="form-actions">
                {addStudyBlock && (
                  <button type="button" className="secondary" onClick={() => addStudyBlock({
                    date: s.today, courseId: rec.courseId, assessmentId: rec.assessmentId, title: rec.title, minutes: rec.suggestedMinutes
                  })}>
                    Add block
                  </button>
                )}
                {rec.assessmentId && <button type="button" className="text-button" onClick={() => openWorkflow({ view: 'progress', id: rec.assessmentId })}>
                  Update progress
                </button>}
              </div>
            </div>
          ))}
        </div>}

        {save && guidance.data && <LearningGuidanceSection
          s={s} items={guidance.data.items} save={save} busy={busy} addStudyBlock={addStudyBlock} openWorkflow={openWorkflow}
        />}

        {previouslyPostponed && <p className="schedule-hint">
          {previouslyPostponed.title} has moved {previouslyPostponed.postponements} times. Would breaking it into a smaller step help?
          <button className="text-button" onClick={() => openWorkflow({ view: 'workload', id: previouslyPostponed.assessmentId })}>Review remaining work</button>
        </p>}

        {logged > 0 && <p className="day-summary">{durationLabel(logged)} reported today{plan > 0 && ' · ' + durationLabel(plan) + ' planned'}</p>}
      </section>

      <aside className="workspace-section deadlines-section" aria-labelledby="today-deadlines-heading">
        <div className="section-heading">
          <h2 id="today-deadlines-heading">{all ? 'Semester deadlines' : 'Deadlines in the next two weeks'}</h2>
        </div>
        {!nearDeadlines.length && !all && <p className="quiet">No deadlines in the next two weeks.</p>}
        {(all ? deadlines : nearDeadlines).map(item => (
          <button type="button" className="deadline-row" key={item.id} onClick={() => selectEntry({
            id: item.id, date: item.dueDate, title: item.title, courseId: item.courseId, type: 'deadline',
            label: item.deadlineStatus === 'tentative' ? 'Tentative deadline' : 'Deadline'
          })}>
            <span>
              <strong>{item.title}</strong>
              <small>{code(item.courseId)}{item.deadlineStatus === 'tentative' && ' · Tentative'}{item.weightPercent !== null && ' · ' + item.weightPercent + '%'}</small>
            </span>
            <time dateTime={item.dueDate} data-due-today={item.dueDate === s.today}>
              {item.dueDate === s.today ? 'Today' : monthDay(item.dueDate)}
            </time>
          </button>
        ))}
        {deadlines.length > nearDeadlines.length && (
          <button className="text-button under-list" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show next two weeks' : 'See semester deadlines'}
          </button>
        )}
        {lastApplied && lastApplied.changes.some(change => change.before?.mode === 'timed' || change.after?.mode === 'timed') && (
          <div className="workspace-disclosure">
            <button className="text-button" onClick={() => openWorkflow({ view: 'review', id: lastApplied.id })}>View last calendar update</button>
          </div>
        )}
      </aside>
      <div className="today-followup">
        <WorkloadSummary s={s} edit={id => openWorkflow({ view: 'workload', id })} openSettings={() => openWorkflow({ view: 'study-hours' })}/>
        {updatesPending && openConnections && <p><button className="text-button" onClick={() => openConnections()}>Review new course updates</button></p>}
        <ClassUpdates s={s} compact onAll={openConnections && (() => openConnections('updates'))} openAssessment={openAssessment}/>
        <GradeFollowUps key={s.semester.id} s={s} grade={id => openWorkflow({ view: 'grades', id })}/>
      </div>
    </div>
  </section>;
}

export function Progress({ s, grade, report, openCourse }: {
  s: StudentContext; grade: (id?: string) => void; report: () => void; openCourse: (id: string) => void;
}) {
  const monday = calendarDay(s.today, 1 - calendarWeekday(s.today));
  const weeklyLogs = s.logs.filter(log => log.date >= monday && log.date <= s.today);
  const reportedMinutes = weeklyLogs.reduce((minutes, log) => minutes + log.actualMinutes, 0);
  const finished = weeklyLogs.filter(log => log.outcome === 'finished');
  const bySession = new Map(s.sessions.map(session => [session.id, session]));
  const [allGrades, setAllGrades] = useState(false);
  const pastAssessments = s.assessments.filter(item => item.dueDate <= s.today && item.gradePercent === null && item.deadlineStatus !== 'tentative')
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const grades = (courseId: string): Assessment[] => s.assessments.filter(a => a.courseId === courseId && a.gradePercent !== null)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  const flexible = useQuery({ queryKey: ['progress', s.semester.id, s.revision], queryFn: () => services.getAcademicProgress({}) });
  // Course weekly targets only limit optional review, so show them only when optional review is on.
  const reviewTargets = !!s.profile.studyPlanning?.optionalReview;
  const gradeAvailability = new Map(s.courses.map(course => [course.id,evaluateCourseGrade(course,[])]));
  const gradedCourses = s.courses.filter(c => gradeAvailability.get(c.id)?.executable &&
    (!c.details?.gradingMode || c.details.gradingMode === 'weighted') && (grades(c.id).length > 0 || c.currentGrade > 0));
  const avgGrade = gradedCourses.length
    ? Math.round(gradedCourses.reduce((sum, c) => sum + c.currentGrade, 0) / gradedCourses.length)
    : null;

  return <section className="workspace-page progress-page">
    <div className="page-heading">
      <div><h1 tabIndex={-1}>Progress</h1><p>{s.semester.label}</p></div>
      <div className="form-actions">
        <button className="secondary" onClick={report}>Update progress</button>
        <button onClick={() => grade()}>Record a grade</button>
      </div>
    </div>

    {s.courses.length > 0 && <div className="progress-metrics" aria-label="Progress summary">
      <div className="metric-tile">
        <span>Reported this week</span>
        <strong>{reportedMinutes > 0 ? durationLabel(reportedMinutes) : '0 min'}</strong>
      </div>
      <div className="metric-tile">
        <span>Completed sessions</span>
        <strong>{s.sessions.filter(item => item.status === 'completed').length}</strong>
      </div>
      <div className="metric-tile">
        <span>Current average</span>
        <strong>{avgGrade !== null ? `${avgGrade}%` : 'No grades yet'}</strong>
      </div>
    </div>}

    <div className="today-columns">
      <section className="workspace-section">
        <h2>Study this week</h2>
        <p className="day-summary">
          {reportedMinutes > 0
            ? `${durationLabel(reportedMinutes)} reported since ${shortDate(monday)}`
            : 'No study reports yet this week.'}
        </p>
        {finished.length > 0 && <ul className="progress-finished">{finished.map(log => {
          const session = bySession.get(log.sessionId);
          return session && <li key={log.id}>{session.title}</li>;
        })}</ul>}
        {s.courses.length > 0 && <details className="workspace-disclosure">
          <summary>Breakdown by course</summary>
          <p className="day-summary">{durationLabel((s.profile.studyWorkload ?? defaultStudyWorkload).weeklyMinutes)} weekly pace</p>
          {s.courses.map(course => {
            const goal = s.goals.find(item => item.courseId === course.id);
            const minutes = weeklyLogs.filter(log => bySession.get(log.sessionId)?.courseId === course.id)
              .reduce((total, log) => total + log.actualMinutes, 0);
            return <div className="session progress-row" key={course.id}>
              <div>
                <strong>{displayCourseCode(course.code, course.name)}</strong>
                <p>{durationLabel(minutes)} reported{reviewTargets && goal && goal.weeklyMinutes > 0 && ` of ${durationLabel(goal.weeklyMinutes)} weekly review`}</p>
                {reviewTargets && goal && goal.weeklyMinutes > 0 && (
                  <progress aria-label={course.code + ' weekly study progress'} max={goal.weeklyMinutes} value={Math.min(minutes, goal.weeklyMinutes)}/>
                )}
              </div>
              <button className="text-button" onClick={() => openCourse(course.id)}>Course goals</button>
            </div>;
          })}
        </details>}
        {!s.courses.length && <p className="quiet">Add a course to track study progress.</p>}
      </section>

      <section className="workspace-section">
        <h2>Grades</h2>
        {pastAssessments.length > 0 && <>
          <p className="day-summary">Awaiting grades</p>
          {(allGrades ? pastAssessments : pastAssessments.slice(0, 3)).map(a => (
            <div className="session" key={a.id}>
              <div><strong>{a.title}</strong><p>{displayCourseCode(s.courses.find(course => course.id === a.courseId)?.code)} · {monthDay(a.dueDate)}</p></div>
              <GradeButton assessment={a} open={grade}/>
            </div>
          ))}
          {pastAssessments.length > 3 && (
            <button className="text-button" aria-expanded={allGrades} onClick={() => setAllGrades(!allGrades)}>
              {allGrades ? 'Show fewer' : `Show all ${pastAssessments.length} awaiting grades`}
            </button>
          )}
        </>}
        {s.courses.map(course => {
          const assessed = grades(course.id);
          const availability = gradeAvailability.get(course.id);
          const weighted = availability?.executable && (!course.details?.gradingMode || course.details.gradingMode === 'weighted');
          return <details className="workspace-disclosure" key={course.id}>
            <summary>
              {displayCourseCode(course.code, course.name)} · {weighted && (assessed.length > 0 || course.currentGrade > 0) ? `${course.currentGrade}% current`
                : weighted ? 'No grades yet' : course.details?.gradingMode === 'passFail' ? 'Pass/fail' : 'Alternative grading'}
            </summary>
            {availability?.limitationNote && <p className="quiet">{availability.limitationNote}</p>}
            {assessed.map(a => (
              <div className="session" key={a.id}>
                <div><strong>{a.title}</strong><p>{a.gradePercent}%</p></div>
                <GradeButton assessment={a} open={grade}/>
              </div>
            ))}
            {!assessed.length && <p className="quiet">No assessment grades recorded yet.</p>}
          </details>;
        })}
        {!s.courses.length && <p className="quiet">Add a course to track grades.</p>}
      </section>
    </div>

    {!!flexible.data?.flexibleAssessments?.length && <section className="workspace-section">
      <h2>Course requirements</h2>
      {flexible.data.flexibleAssessments.map(item => {
        const activity = s.academicActivities?.find(a => a.id === item.id);
        return <div className="session" key={item.id}>
          <div>
            <strong>{activity?.title}</strong>
            <p>{item.completed} completed{item.required !== undefined && ' of ' + item.required}{item.before && ' · ' +
              item.completedBefore + ' of ' + item.requiredBefore + ' by ' + monthDay(item.before)}</p>
          </div>
        </div>;
      })}
    </section>}
  </section>;
}

export function Connections({ editor, busy, openTimetable, openAssessment, initialTab }: {
  editor: EditorProps; busy: boolean; openTimetable: () => void; openAssessment: (courseId: string, assessmentId: string) => void;
  initialTab: 'school' | 'updates';
}) {
  const [tab, setTab] = useState<'school' | 'calendar' | 'updates'>(initialTab);
  return <section className="workspace-page connections-page">
    <div className="page-heading"><div><h1 tabIndex={-1}>Connections</h1><p>{editor.s.semester.label}</p></div></div>
    <nav className="workspace-tabs" aria-label="Connection sections">
      <button className="text-button" aria-current={tab === 'school' ? 'page' : undefined} onClick={() => setTab('school')}>School platforms</button>
      <button className="text-button" aria-current={tab === 'calendar' ? 'page' : undefined} onClick={() => setTab('calendar')}>Calendar and mail</button>
      <button className="text-button" aria-current={tab === 'updates' ? 'page' : undefined} onClick={() => setTab('updates')}>Updates</button>
    </nav>
    <div hidden={tab !== 'school'}><LmsIntegration editor={editor} busy={busy}/></div>
    <div hidden={tab !== 'calendar'}><CalendarIntegration editor={editor} openTimetable={openTimetable} busy={busy}/></div>
    {tab === 'updates' && ((editor.s.integrationUpdates?.length ?? 0) > 0
      ? <ClassUpdates s={editor.s} openAssessment={openAssessment}/>
      : <p className="quiet">No course updates saved yet.</p>)}
  </section>;
}

export function Settings({ editor, createSemester, openConnections }: {
  editor: EditorProps;
  createSemester: (input: import('../../../shared/services').SemesterSetupInput) => void;
  openConnections: () => void;
}) {
  const [theme, setTheme] = useState<ThemeChoice>(() => resolveStoredTheme());
  const [palette, setPalette] = useState<PaletteChoice>(() => resolveStoredPalette());

  function selectTheme(next: ThemeChoice) {
    setTheme(next);
    applyTheme(next, true);
  }

  function selectPalette(next: PaletteChoice) {
    setPalette(next);
    applyPalette(next, true);
  }

  return <section className="workspace-page settings-page">
    <div className="page-heading">
      <h1 tabIndex={-1}>Settings</h1>
    </div>

    <details className="settings-disclosure" open>
      <summary>Appearance <small>{themeOptions.find(option=>option.id===theme)?.label} · {paletteOptions.find(option=>option.id===palette)?.label}</small></summary>
      <div className="disclosure-body settings-appearance-stack">
        <fieldset className="theme-fieldset">
          <legend>Mode</legend>
          <div className="theme-choices">
            {themeOptions.map(option => (
              <label key={option.id} className="theme-choice">
                <input
                  type="radio"
                  name="motion-theme"
                  value={option.id}
                  checked={theme === option.id}
                  onChange={() => selectTheme(option.id)}
                />
                <span className="theme-choice-top">
                  <strong>{option.label}</strong>
                  <span className="theme-swatches" aria-hidden="true">
                    {option.swatches.map((hex, idx) => <i key={idx} style={{ background: hex }}/>)}
                  </span>
                </span>
                <small>{option.description}</small>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="theme-fieldset">
          <legend>Accent shade</legend>
          <div className="palette-choices">
            {paletteOptions.map(option => (
              <label key={option.id} className="palette-choice">
                <input
                  type="radio"
                  name="motion-palette"
                  value={option.id}
                  checked={palette === option.id}
                  onChange={() => selectPalette(option.id)}
                />
                <span className="palette-dot" aria-hidden="true" style={{ background: option.swatch, boxShadow: `0 0 0 3px ${option.tint}` }}/>
                <span className="palette-copy">
                  <strong>{option.label}</strong>
                  <small>{option.description}</small>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {motionDesktop?.windowCommand && <fieldset className="theme-fieldset desktop-window-settings">
          <legend>Desktop window</legend>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => void motionDesktop?.windowCommand?.('smaller')}>Zoom out</button>
            <button type="button" className="secondary" onClick={() => void motionDesktop?.windowCommand?.('reset')}>Actual size (100%)</button>
            <button type="button" className="secondary" onClick={() => void motionDesktop?.windowCommand?.('larger')}>Zoom in</button>
            <button type="button" className="secondary" onClick={() => void motionDesktop?.windowCommand?.('fullscreen')}>Toggle full screen</button>
          </div>
        </fieldset>}
      </div>
    </details>

    <Profile {...editor}/>

    <section className="workspace-section">
      <h2>Semester</h2>
      <div>
        <SemesterDetails {...editor}/>
        <TeachingExceptions {...editor}/>
        <details className="workspace-disclosure">
          <summary>Start a new semester</summary>
          <form className="edit-form" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            createSemester({ label: String(form.get('label')), start: String(form.get('start')), end: String(form.get('end')),
              schoolDates: selectedSchoolDates(form) });
          }}>
            <SemesterSetupFields/>
            <button>Create &amp; open semester</button>
          </form>
        </details>
      </div>
    </section>

    <button className="secondary" onClick={openConnections}>Open Connections</button>

    <details className="settings-disclosure">
      <summary>Developer tools</summary>
      <div className="disclosure-body"><OptionalAiAssistDisclosure/><DebugClockDisclosure editor={editor}/></div>
    </details>
  </section>;
}

function OptionalAiAssistDisclosure() {
  const [config, setConfig] = useState<AiAssistPublicConfig | null>(null);
  const [provider, setProvider] = useState<AiAssistProviderId>('openai');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [enabled, setEnabled] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');

  useEffect(() => {
    void services.getAiAssistConfig({}).then(loaded => {
      setConfig(loaded);
      setProvider(loaded.provider);
      setBaseUrl(loaded.baseUrl);
      setModel(loaded.model);
      setEnabled(loaded.enabled);
    }).catch(() => {});
  }, []);

  const preset = AI_ASSIST_PROVIDERS.find(p => p.id === provider) ?? AI_ASSIST_PROVIDERS[0];

  function selectProvider(next: AiAssistProviderId) {
    setProvider(next);
    const p = AI_ASSIST_PROVIDERS.find(item => item.id === next);
    if (p && next !== 'custom') {
      setBaseUrl(p.baseUrl);
      setModel(p.defaultModel);
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setStatus('');
    try {
      const saved = await services.saveAiAssistConfig({
        enabled,
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        apiKey: apiKey.trim() || undefined,
      });
      setConfig(saved);
      setEnabled(saved.enabled);
      setApiKey('');
      setStatus(saved.enabled ? 'Saved. Optional AI assist is available during syllabus review.' : 'Saved. AI assist is off.');
    } catch (failure) {
      setStatus(failure instanceof Error ? failure.message.replace(/^[A-Z_]+:\s*/, '') : 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey() {
    setSaving(true);
    setStatus('');
    try {
      const saved = await services.saveAiAssistConfig({
        enabled: false,
        provider,
        baseUrl: baseUrl.trim() || undefined,
        model: model.trim() || undefined,
        clearKey: true,
      });
      setConfig(saved);
      setEnabled(false);
      setApiKey('');
      setStatus('API key removed. Motion uses local deterministic parsing only.');
    } catch (failure) {
      setStatus(failure instanceof Error ? failure.message.replace(/^[A-Z_]+:\s*/, '') : 'Could not clear key.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <details className="settings-disclosure">
      <summary>
        Optional AI assist
        <small>{config?.enabled ? `On · ${AI_ASSIST_PROVIDERS.find(p => p.id === config.provider)?.label ?? config.provider}` : 'Off (local only)'}</small>
      </summary>
      <div className="disclosure-body">
        <p className="quiet">
          Motion works completely offline without AI. If you have your own OpenAI-compatible API key, you can optionally add it here to suggest answers for ambiguous syllabus review items. Keys stay local on this machine and are never required.
        </p>
        <form className="edit-form" onSubmit={e => void handleSave(e)}>
          <label className="planning-toggle-card">
            <input
              type="checkbox"
              checked={enabled}
              onChange={e => setEnabled(e.target.checked)}
            />
            <span>
              <strong>Enable AI suggestions during syllabus review</strong>
              <small>Only sends the excerpt for the single question you ask it to help with. Never changes your records automatically.</small>
            </span>
          </label>
          <div className="form-grid">
            <label>
              Provider
              <select value={provider} onChange={e => selectProvider(e.target.value as AiAssistProviderId)}>
                {AI_ASSIST_PROVIDERS.map(item => (
                  <option key={item.id} value={item.id}>{item.label}</option>
                ))}
              </select>
            </label>
            <label>
              Model
              <input
                maxLength={120}
                value={model}
                placeholder={preset.defaultModel || 'e.g. gpt-4o-mini'}
                onChange={e => setModel(e.target.value)}
              />
            </label>
          </div>
          {provider === 'custom' && (
            <label>
              API base URL
              <input
                maxLength={300}
                value={baseUrl}
                placeholder="https://api.example.com/v1"
                onChange={e => setBaseUrl(e.target.value)}
              />
            </label>
          )}
          <label>
            API key {config?.keyPreview ? `(saved: ${config.keyPreview})` : ''}
            <input
              type="password"
              autoComplete="off"
              maxLength={500}
              value={apiKey}
              placeholder={config?.keyPreview ? 'Leave blank to keep saved key' : preset.keyHint}
              onChange={e => setApiKey(e.target.value)}
            />
          </label>
          {status && <p className="quiet" role="status">{status}</p>}
          <div className="form-actions">
            <button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save AI settings'}</button>
            {config?.keyPreview && (
              <button type="button" className="text-button danger" disabled={saving} onClick={() => void handleClearKey()}>
                Remove saved key
              </button>
            )}
          </div>
        </form>
      </div>
    </details>
  );
}

function DebugClockDisclosure({ editor }: { editor: EditorProps }) {
  const { s, save } = editor;
  const resolved = resolveClock(s.profile.timezone, s.clock);
  const [simInput, setSimInput] = useState(() => dateInput(resolved.nowIso, s.profile.timezone));

  return (
    <details className="settings-disclosure">
      <summary>
        Developer &amp; debug clock
        <small>{resolved.mode === 'simulated' ? `Simulated · ${shortDate(resolved.date)} ${clockLabel(resolved.minutes)}` : 'Live local clock'}</small>
      </summary>
      <div className="disclosure-body">
        <p className="quiet">
          By default Motion uses your real local date and time ({s.profile.timezone}). Use the simulated clock to test future deadlines, day rollover, or semester planning without changing your system clock.
        </p>
        <form className="edit-form" onSubmit={event => {
          event.preventDefault();
          const iso = timestamp(simInput, s.profile.timezone);
          void save(() => services.setSimulatedClock({ now: iso }), 'Simulated clock set.').catch(() => {});
        }}>
          <label>
            Simulated date and time
            <WorkspaceDateField type="datetime-local" required value={simInput} onChange={e => setSimInput(e.target.value)} />
          </label>
          <div className="form-actions">
            <button type="submit">Set simulated clock</button>
            <button type="button" className="secondary" onClick={() => {
              const nextIso = simulatedTimestampForDate(calendarDay(resolved.date, 1), resolved.minutes, s.profile.timezone);
              setSimInput(dateInput(nextIso, s.profile.timezone));
              void save(() => services.setSimulatedClock({ now: nextIso }), 'Advanced simulated clock by 1 day.').catch(() => {});
            }}>+1 day</button>
            {resolved.mode === 'simulated' && (
              <button type="button" className="text-button" onClick={() => {
                void save(() => services.setSimulatedClock({ now: null }), 'Returned to live clock.').catch(() => {});
              }}>Reset to live clock</button>
            )}
          </div>
        </form>
        <h3>Timelapse</h3>
        <ClockPlayback key={s.semester.id + ':' + simInput} s={s} initialTime={simInput}/>
      </div>
    </details>
  );
}
