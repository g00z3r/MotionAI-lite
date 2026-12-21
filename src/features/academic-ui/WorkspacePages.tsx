import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { academicDeadlines, calendarDay, calendarWeekday } from '../../../shared/academicCalendar';
import type { Assessment, StudentContext } from '../../../shared/types';
import { defaultStudyWorkload, todaySuggestionsEnabled } from '../../../shared/studyWorkload';
import { services } from '../../api';
import { calendarEntries, type CalendarEntry, type CalendarType } from './calendarLayout';
import { EntryRow, type StudyBlockStart } from './Planner';
import type { ChangeSelection } from './ProvisionalChangeMenu';
import { clockLabel, dateInput, longDate, monthDay, shortDate, timestamp } from './workspaceDates';
import { resolveClock } from '../../../shared/clock';
import { evaluateCourseGrade } from '../../../shared/gradingEngine';
import { GradeButton, type Workflow } from './CommandCentre';
import { Profile, SemesterDetails, type EditorProps } from './Editors';
import { WorkloadSummary } from './Workload';
import { TeachingExceptions } from './TeachingExceptions';
import { applyTheme, resolveStoredTheme, themeOptions, type ThemeChoice } from './theme';
import { LearningGuidanceSection, focusBySession, useLearningGuidance } from './LearningGuidance';
import type { Save } from './CommandCentre';

const primaryTypes = new Set<CalendarType>(['study', 'class', 'work', 'personal']);

const durationLabel = (minutes: number) => {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return m ? `${h} hr ${m} min` : `${h} hr`;
};

export function Today({
  s, selectEntry, openWorkflow, goCalendar, startOnboarding, addCourseManual, editAvailability,
  inviteDismissed, dismissInvite, confirmStudy, changeStudy, dismissStudy, justConfirmedId, addStudyBlock, save, busy = false
}: {
  s: StudentContext;
  selectEntry: (entry: CalendarEntry) => void;
  openWorkflow: (action: Workflow) => void;
  goCalendar: () => void;
  startOnboarding: () => void;
  addCourseManual: () => void;
  editAvailability: () => void;
  inviteDismissed: boolean;
  dismissInvite: () => void;
  confirmStudy?: (id: string) => void;
  changeStudy?: (id: string, selection: ChangeSelection) => void;
  dismissStudy?: (id: string) => void;
  justConfirmedId?: string | null;
  addStudyBlock?: (start: StudyBlockStart) => void;
  save?: Save;
  busy?: boolean;
}) {
  const [all, setAll] = useState(false);
  const [briefingOpen, setBriefingOpen] = useState(false);
  const [moreRecommendations, setMoreRecommendations] = useState(false);
  const today = calendarEntries(s, s.today, primaryTypes);
  const recommendations = today.filter(item => item.type === 'study' && !item.block && !item.result)
    .sort((a, b) => Number(a.studyKind === 'review') - Number(b.studyKind === 'review'));
  const appointments = today.filter(item => item.type !== 'study' || !!item.block);
  const showUnscheduledList = todaySuggestionsEnabled(s.profile.studyPlanning) && s.courses.length > 0 && s.today >= s.semester.start && s.today <= s.semester.end;
  const scheduledAssessmentIdsToday = new Set(
    s.sessions.filter(item => item.date === s.today && item.status !== 'missed' && item.assessmentId).map(item => item.assessmentId!)
  );
  const unscheduledRecs = useQuery({
    queryKey: ['today-unscheduled-recs', s.semester.id, s.revision, s.today],
    queryFn: () => services.getBlockRecommendations({ date: s.today, durationMinutes: s.profile.preferredSessionMinutes }),
    enabled: showUnscheduledList
  });
  const extraSuggestions = (unscheduledRecs.data ?? []).filter(
    rec => !rec.assessmentId || !scheduledAssessmentIdsToday.has(rec.assessmentId)
  );
  const previouslyPostponed = s.sessions.find(item => item.mode === 'flexible' && item.date >= s.today &&
    item.status === 'planned' && !!item.assessmentId && (item.postponements ?? 0) >= 2);
  const deadlines = academicDeadlines(s).filter(item => item.dueDate >= s.today && item.gradePercent === null)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || (a.start || '').localeCompare(b.start || ''));
  const pending = s.proposals.at(-1)?.status === 'pending';
  const lastApplied = s.proposals.filter(item => item.status === 'applied' && (item.changes.length || item.commitmentChange)).at(-1);
  const plan = s.sessions.filter(item => item.date === s.today && item.status === 'planned').reduce((minutes, item) => minutes + item.durationMinutes, 0);
  const logged = s.logs.filter(item => item.date === s.today).reduce((minutes, item) => minutes + item.actualMinutes, 0);
  const unreported = s.sessions.filter(item => item.date < s.today && item.status === 'planned' && (item.mode === 'timed' || item.assessmentId)).length;
  const hasTodayStudy = s.sessions.some(item => item.date === s.today && item.status === 'planned');
  const briefing = useQuery({
    queryKey: ['briefing', s.semester.id, s.revision, s.today],
    queryFn: () => services.getDailyBriefing({ date: s.today }),
    enabled: briefingOpen
  });
  const code = (id?: string) => s.courses.find(course => course.id === id)?.code;
  const guidance = useLearningGuidance(s);
  const focus = focusBySession(guidance.data?.items);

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
  const showLegacyNotice = !pending && !showShiftReminder && !!s.legacyStudyPlan;
  const showStudyInvite = !pending && !showShiftReminder && !showLegacyNotice && !s.sessions.length && !inviteDismissed;

  return <section className="workspace-page today-page">
    <div className="page-heading">
      <div><h1 tabIndex={-1}>Today</h1><p>{longDate(s.today)}</p></div>
      <div className="form-actions">
        {hasTodayStudy && <button className="secondary" onClick={() => openWorkflow({ view: 'check-in' })}>Daily check-in</button>}
        <button className={s.sessions.length ? '' : 'secondary'} onClick={() => openWorkflow({ view: 'log' })}>Report study</button>
      </div>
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

    {showLegacyNotice && <div className="schedule-notice">
      <div><strong>Review your study plan</strong><p>New plans use the weekly pace and protected time in Settings.</p></div>
      <button className="secondary" onClick={() => openWorkflow({ view: 'plan' })}>Preview updated plan</button>
    </div>}

    {showStudyInvite && <div className="schedule-notice study-invite">
      <div>
        <strong>Want help pacing your study?</strong>
        <p>Your classes and deadlines are in place. Preview tentative study recommendations anytime — nothing is added without your approval.</p>
      </div>
      <div className="form-actions">
        <button onClick={() => openWorkflow({ view: 'plan' })}>Preview study recommendations</button>
        <button className="text-button" onClick={dismissInvite}>Not now</button>
      </div>
    </div>}

    <WorkloadSummary s={s} edit={id => openWorkflow({ view: 'workload', id })} openSettings={editAvailability}/>

    <div className="today-columns">
      <section className="workspace-section">
        <div className="section-heading">
          <h2>On your calendar</h2>
          <button className="text-button" onClick={goCalendar}>Open calendar →</button>
        </div>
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
          : <p className="quiet">Nothing timed on your calendar today.</p>}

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
                <strong>{rec.courseCode} · {rec.title}</strong>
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
                <button type="button" className="text-button" onClick={() => openWorkflow({ view: 'log' })}>
                  Report
                </button>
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
        {unreported > 0 && (
          <button className="text-button under-list" onClick={() => openWorkflow({ view: 'log' })}>Report past study ({unreported})</button>
        )}

        <details className="workspace-disclosure" onToggle={event => setBriefingOpen(event.currentTarget.open)}>
          <summary>Daily summary</summary>
          {briefing.isPending && <p role="status">Loading summary…</p>}
          {briefing.isError && <p role="alert">{briefing.error.message} <button className="text-button" onClick={() => void briefing.refetch()}>Retry</button></p>}
          {briefing.data && <p>{briefing.data.text}</p>}
        </details>
      </section>

      <section className="workspace-section deadlines-section">
        <div className="section-heading"><h2>Upcoming deadlines</h2></div>
        {!deadlines.length && <p className="quiet">No upcoming deadlines.</p>}
        {(all ? deadlines : deadlines.slice(0, 5)).map(item => (
          <button className="deadline-row" key={item.id} onClick={() => selectEntry({
            id: item.id, date: item.dueDate, title: item.title, courseId: item.courseId, type: 'deadline',
            label: item.deadlineStatus === 'tentative' ? 'Tentative deadline' : 'Deadline'
          })}>
            <span>
              <strong>{item.title}</strong>
              <small>{code(item.courseId)}{item.deadlineStatus === 'tentative' && ' · Tentative'}{item.weightPercent !== null && ' · ' + item.weightPercent + '%'}</small>
            </span>
            <time dateTime={item.dueDate}>{item.dueDate === s.today ? 'Today' : monthDay(item.dueDate)}</time>
          </button>
        ))}
        {deadlines.length > 5 && (
          <button className="text-button under-list" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? 'Show fewer deadlines' : `Show all ${deadlines.length} deadlines`}
          </button>
        )}
        {lastApplied && lastApplied.changes.some(change => change.before?.mode === 'timed' || change.after?.mode === 'timed') && (
          <div className="workspace-disclosure">
            <button className="text-button" onClick={() => openWorkflow({ view: 'review', id: lastApplied.id })}>View last calendar update</button>
          </div>
        )}
      </section>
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
  const pastAssessments = s.assessments.filter(item => item.dueDate <= s.today && item.gradePercent === null)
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
        <button className="secondary" onClick={report}>Report study</button>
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
                <strong>{course.code}</strong>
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
          <p className="day-summary">Ready to record</p>
          {(allGrades ? pastAssessments : pastAssessments.slice(0, 3)).map(a => (
            <div className="session" key={a.id}>
              <div><strong>{a.title}</strong><p>{s.courses.find(course => course.id === a.courseId)?.code} · {monthDay(a.dueDate)}</p></div>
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
              {course.code} · {weighted && (assessed.length > 0 || course.currentGrade > 0) ? `${course.currentGrade}% current`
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

export function Settings({ editor, createSemester }: {
  editor: EditorProps;
  createSemester: (name: string, start: string, end: string) => void;
}) {
  const [theme, setTheme] = useState<ThemeChoice>(() => resolveStoredTheme());

  function selectTheme(next: ThemeChoice) {
    setTheme(next);
    applyTheme(next, true);
  }

  return <section className="workspace-page settings-page">
    <div className="page-heading">
      <h1 tabIndex={-1}>Settings</h1>
    </div>

    <details className="settings-disclosure">
      <summary>Appearance <small>{themeOptions.find(option=>option.id===theme)?.label}</small></summary>
      <fieldset className="theme-fieldset disclosure-body">
        <legend className="sr-only">Theme</legend>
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
    </details>

    <Profile {...editor}/>

    <details className="settings-disclosure">
      <summary>
        Semester dates, breaks &amp; new term
        <small>{editor.s.semester.label} · {monthDay(editor.s.semester.start)} – {monthDay(editor.s.semester.end)}</small>
      </summary>
      <div className="disclosure-body">
        <SemesterDetails {...editor}/>
        <TeachingExceptions {...editor}/>
        <details className="workspace-disclosure">
          <summary>Start a new semester</summary>
          <form className="edit-form" onSubmit={event => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            createSemester(String(form.get('label')), String(form.get('start')), String(form.get('end')));
          }}>
            <label>Semester name<input name="label" maxLength={80} required placeholder="Winter 2027"/></label>
            <div className="form-grid">
              <label>First day<input name="start" type="date" required/></label>
              <label>Last day<input name="end" type="date" required/></label>
            </div>
            <button>Create &amp; open semester</button>
          </form>
        </details>
      </div>
    </details>

    <DebugClockDisclosure editor={editor}/>
  </section>;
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
            <input type="datetime-local" required value={simInput} onChange={e => setSimInput(e.target.value)} />
          </label>
          <div className="form-actions">
            <button type="submit">Set simulated clock</button>
            <button type="button" className="secondary" onClick={() => {
              const nextIso = new Date(resolved.nowMs + 86_400_000).toISOString();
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
      </div>
    </details>
  );
}
