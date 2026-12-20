import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { services, setActiveSemester } from '../../api';
import { WorkflowContent, workflowTitles, type Save, type UndoAction, type Workflow } from './CommandCentre';
import { CourseWorkspace, type CourseSelection } from './CourseWorkspace';
import { SetupUpload, type EditorProps } from './Editors';
import { EventDetails } from './EventDetails';
import { OnboardingFlow } from './OnboardingFlow';
import { TimetableImport } from './TimetableImport';
import { Planner, type EventStart, type StudyBlockStart } from './Planner';
import type { ChangeSelection } from './ProvisionalChangeMenu';
import { StudySessionControls, useStudySession } from './StudySession';
import { syncLegacySystemTheme } from './theme';
import { WorkspaceDialog } from './WorkspaceDialog';
import { Progress, Settings, Today } from './WorkspacePages';
import type { CalendarEntry } from './calendarLayout';
import { clockLabel, clockValue, longDate, timestamp } from './workspaceDates';
import { initialCalendarDate, resolveClock } from '../../../shared/clock';

const pages = ['Today', 'Calendar', 'Courses', 'Progress', 'Settings'] as const;
type Page = typeof pages[number] | 'Import' | 'Timetable import' | 'Onboarding';
type Dialog =
  | { kind: 'quick' }
  | { kind: 'event'; entry: CalendarEntry }
  | { kind: 'workflow'; workflow: Workflow }
  | { kind: 'new-semester' };
type Message = { text: string; tone: 'busy' | 'error' | 'success'; undo?: UndoAction };
const defaultCourse: CourseSelection = { id: '', section: 'Assessments' };

export default function App() {
  const client = useQueryClient();
  const [page, setPage] = useState<Page>('Today');
  const [calendarDate, setCalendarDate] = useState('');
  const [justConfirmedId, setJustConfirmedId] = useState<string | null>(null);
  const [course, setCourse] = useState(defaultCourse);
  const [dialog, setDialog] = useState<Dialog>();
  const [message, setMessage] = useState<Message>();
  const writePending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [dirty, setChanged] = useState(false);
  const draftOwners = useRef<string[]>([]);
  const [guardError, setGuardError] = useState('');
  const [pending, setPending] = useState<(() => void) | null>(null);
  const afterSave = useRef<{ owner: string; next: () => void } | null>(null);
  const term = useRef('');
  const main = useRef<HTMLElement>(null);
  const mountedPage = useRef<Page>('Today');
  const [skippedOnboarding, setSkippedOnboarding] = useState<Record<string, boolean>>({});
  const [activeOnboarding, setActiveOnboarding] = useState<Record<string, boolean>>({});
  const [dismissedInvite, setDismissedInvite] = useState<Record<string, boolean>>({});

  useEffect(() => syncLegacySystemTheme(), []);

  const context = useQuery({
    queryKey: ['context'],
    queryFn: async () => {
      const value = await services.getStudentContext({});
      if (draftOwners.current.length && term.current && term.current !== value.semester.id) {
        throw new Error('The semester changed elsewhere. Finish or discard your draft.');
      }
      term.current = value.semester.id;
      setActiveSemester(value.semester.id);
      return value;
    },
    staleTime: 15000,
    refetchOnWindowFocus: 'always'
  });
  const semesters = useQuery({ queryKey: ['semesters'], queryFn: () => services.listSemesters({}) });
  const s = context.data;
  const timer = useStudySession(s);

  useEffect(() => {
    if (s && s.courses.length === 0 && !skippedOnboarding[s.semester.id] && !activeOnboarding[s.semester.id]) {
      setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
    }
  }, [s?.semester.id, s?.courses.length]);

  useEffect(() => {
    function guard(event: BeforeUnloadEvent) {
      if (dirty) { event.preventDefault(); event.returnValue = ''; }
    }
    window.addEventListener('beforeunload', guard);
    return () => window.removeEventListener('beforeunload', guard);
  }, [dirty]);

  useEffect(() => {
    function quick(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && !event.altKey) {
        event.preventDefault();
        if (!dialog && !pending && !writePending.current && s) setDialog({ kind: 'quick' });
      }
    }
    window.addEventListener('keydown', quick);
    return () => window.removeEventListener('keydown', quick);
  }, [dialog, pending, s]);

  useEffect(() => {
    if (mountedPage.current === page) return;
    mountedPage.current = page;
    window.scrollTo(0, 0);
    main.current?.querySelector('h1')?.focus({ preventScroll: true });
  }, [page]);

  // Automatic day rollover when running on live clock
  useEffect(() => {
    if (!s || s.clock?.mode === 'simulated') return;
    const checkRollover = () => {
      const liveDate = resolveClock(s.profile.timezone, s.clock).date;
      if (liveDate !== s.today) {
        void client.invalidateQueries({ queryKey: ['context'] });
      }
    };
    const timer = window.setInterval(checkRollover, 30_000);
    return () => clearInterval(timer);
  }, [s?.today, s?.profile.timezone, s?.clock?.mode, client]);

  useEffect(() => {
    if (message?.tone !== 'success') return;
    const timeout = window.setTimeout(() => setMessage(undefined), message.undo ? 8000 : 4600);
    return () => clearTimeout(timeout);
  }, [message]);

  function setDirty(value: boolean, owner = '') {
    const next = value ? [...new Set([...draftOwners.current, owner])] : draftOwners.current.filter(id => id !== owner);
    draftOwners.current = next;
    setChanged(next.length > 0);
    if (value || afterSave.current?.owner !== owner) return false;
    const action = afterSave.current.next;
    afterSave.current = null;
    if (next.length) setPending(() => action);
    else { setPending(null); action(); }
    return true;
  }

  const save: Save = async (work, success = 'Saved.', undo) => {
    if (writePending.current) throw new Error('A save is already in progress.');
    writePending.current = true;
    setBusy(true);
    setMessage({ tone: 'busy', text: 'Saving…' });
    try {
      const result = await work();
      await client.invalidateQueries({ queryKey: ['context'] });
      if (client.getQueryState(['context'])?.status === 'error') {
        setMessage({ tone: 'error', text: 'Saved. Refresh the workspace to see the update.' });
      } else {
        setMessage({ tone: 'success', text: typeof success === 'function' ? success() : success, undo });
      }
      return result;
    } catch (failure) {
      const text = failure instanceof Error ? failure.message : 'Could not save. Check your entries and try again.';
      if (afterSave.current) setGuardError(text);
      afterSave.current = null;
      setMessage({ tone: 'error', text: text.replace(/^[A-Z_]+: /, '') });
      throw failure;
    } finally {
      writePending.current = false;
      setBusy(false);
    }
  };

  function navigate(action: () => void) {
    if (writePending.current) return;
    setGuardError('');
    if (draftOwners.current.length) setPending(() => action);
    else action();
  }
  function go(next: Page) {
    if (page === next && !dialog) return;
    navigate(() => { setDialog(undefined); setPage(next); });
  }
  function closeDialog() {
    if (writePending.current) return;
    setDialog(undefined);
    setMessage(previous => previous?.tone === 'error' ? undefined : previous);
  }
  function setWorkflow(workflow: Workflow) { setDialog({ kind: 'workflow', workflow }); }
  function openWorkflow(workflow: Workflow) { navigate(() => { setMessage(undefined); setWorkflow(workflow); }); }
  function openCourse(selection: CourseSelection) {
    navigate(() => { setCourse(selection); setPage('Courses'); setDialog(undefined); });
  }
  function addEvent(start: EventStart) { openWorkflow({ view: start.category === 'timeOff' ? 'time-off' : 'commitments', start }); }
  function addStudyBlock(studyStart: StudyBlockStart) { openWorkflow({ view: 'study-block', studyStart }); }
  function moveStudyDirect(id: string, targetDate: string, startMinute: number, endMinute: number) {
    if (!s) return;
    const existing = s.sessions.find(item => item.id === id && item.mode === 'timed' && item.status === 'planned');
    if (!existing || existing.mode !== 'timed') {
      openWorkflow({ view: 'move', id, destination: targetDate + 'T' + clockValue(startMinute) });
      return;
    }
    const prev = { ...existing };
    const startIso = timestamp(targetDate + 'T' + clockValue(startMinute), s.profile.timezone);
    const endIso = timestamp(targetDate + 'T' + (endMinute >= 1440 ? '23:59' : clockValue(endMinute)), s.profile.timezone);
    void save(
      () => services.updateStudyBlock({ sessionId: id, date: targetDate, start: startIso, end: endIso }),
      `Moved ${existing.title} to ${longDate(targetDate)} · ${clockLabel(startMinute)}.`,
      {
        run: async () => {
          await services.updateStudyBlock({
            sessionId: prev.id,
            date: prev.date,
            start: prev.start,
            end: prev.end,
            reserved: !!prev.reserved
          });
        }
      }
    ).catch(() => {});
  }
  function resizeStudyDirect(id: string, targetDate: string, startMinute: number, endMinute: number) {
    if (!s) return;
    const existing = s.sessions.find(item => item.id === id && item.mode === 'timed' && item.status === 'planned');
    if (!existing || existing.mode !== 'timed') return;
    const prev = { ...existing };
    const startIso = timestamp(targetDate + 'T' + clockValue(startMinute), s.profile.timezone);
    const endIso = timestamp(targetDate + 'T' + (endMinute >= 1440 ? '23:59' : clockValue(endMinute)), s.profile.timezone);
    void save(
      () => services.updateStudyBlock({ sessionId: id, date: targetDate, start: startIso, end: endIso }),
      `Resized ${existing.title} to ${endMinute - startMinute} min.`,
      {
        run: async () => {
          await services.updateStudyBlock({
            sessionId: prev.id,
            date: prev.date,
            start: prev.start,
            end: prev.end,
            reserved: !!prev.reserved
          });
        }
      }
    ).catch(() => {});
  }
  function confirmStudyDirect(id: string) {
    if (!s) return;
    const existing = s.sessions.find(item => item.id === id && item.status === 'planned');
    if (!existing) return;
    setJustConfirmedId(id);
    window.setTimeout(() => setJustConfirmedId(curr => (curr === id ? null : curr)), 900);
    void save(
      () => services.updateStudyBlock({ sessionId: id, reserved: true }),
      `Confirmed ${existing.title}.`,
      {
        run: async () => {
          await services.updateStudyBlock({ sessionId: id, reserved: false });
        }
      }
    ).catch(() => setJustConfirmedId(null));
  }
  function changeStudyDirect(id: string, selection: ChangeSelection) {
    if (!s) return;
    const existing = s.sessions.find(item => item.id === id && item.status === 'planned');
    if (!existing) return;
    const prev = { ...existing };
    if (selection.kind === 'general') {
      void save(
        () => services.updateStudyBlock({ sessionId: id, blockKind: 'general', reserved: false }),
        'Switched to general study time.',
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
      ).catch(() => {});
      return;
    }
    const { rec } = selection;
    void save(
      () => services.updateStudyBlock({
        sessionId: id,
        blockKind: 'dedicated',
        courseId: rec.courseId,
        assessmentId: rec.assessmentId ?? null,
        title: rec.title,
        reserved: false
      }),
      `Changed suggestion to ${rec.courseCode} · ${rec.title}.`,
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
    ).catch(() => {});
  }
  function dismissStudyDirect(id: string) {
    if (!s) return;
    const existing = s.sessions.find(item => item.id === id && item.status === 'planned');
    if (!existing) return;
    const prev = { ...existing };
    void save(
      () => services.deleteStudyBlock({ sessionId: id }),
      `Dismissed ${existing.title}.`,
      prev.mode === 'timed'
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
    ).catch(() => {});
  }
  function selectEntry(entry: CalendarEntry) {
    navigate(() => { setMessage(undefined); setDialog({ kind: 'event', entry }); });
  }
  function openGrade(id?: string) { openWorkflow({ view: 'grades', id }); }
  function switchSemester(id: string, create?: () => Promise<string>) {
    navigate(() => {
      void save(async () => {
        await client.cancelQueries();
        const selected = await services.selectSemester({ id: create ? await create() : id });
        term.current = selected.semester.id;
        setActiveSemester(selected.semester.id);
        client.setQueryData(['context'], selected);
        await client.invalidateQueries({ queryKey: ['semesters'] });
        setCourse(defaultCourse);
        setCalendarDate('');
        setDialog(undefined);
        setPage('Today');
      }, create ? 'New semester created.' : 'Semester opened.').catch(() => {});
    });
  }

  const editor: EditorProps | undefined = s && {
    s, save, dirty: setDirty, isDirty: dirty, openImport: () => go('Import'),
    refresh: async () => { await context.refetch({ throwOnError: true }); }
  };
  const date = calendarDate || (s ? initialCalendarDate(s.today, s.semester) : '');
  const actions: [string, () => void][] = [
    ['Add a study block', () => addStudyBlock({ date })],
    ['Upload syllabi', () => go(s && !s.courses.length ? 'Onboarding' : 'Import')],
    ['Add a course manually', () => openCourse({ ...defaultCourse, adding: true })],
    ['Add an event', () => addEvent({ date })],
    ['Add a work shift', () => addEvent({ date, category: 'work' })],
    ['Book time off', () => addEvent({ date, category: 'timeOff' })],
    ['Explore or update study plan', () => openWorkflow({ view: 'plan' })],
    ['Report study', () => openWorkflow({ view: 'log' })],
    ['Daily check-in', () => openWorkflow({ view: 'check-in' })],
    ['Record a grade', () => openGrade()],
    ['Edit study hours & settings', () => go('Settings')],
    ['Review suggested changes', () => openWorkflow({ view: 'review' })],
    ['Start a new semester', () => navigate(() => setDialog({ kind: 'new-semester' }))]
  ];

  const status = message && <div className={'workspace-message message-' + message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>
    {message.tone === 'busy' && <span className="spinner" aria-hidden="true"/>}<span>{message.text}</span>
    {message.undo && <button className="text-button undo-button" disabled={busy} onClick={() => {
      const undo = message.undo!;
      void save(undo.run, 'Change undone.').catch(() => {});
    }}>{message.undo.label || 'Undo'}</button>}
    {message.tone === 'error' && <button className="text-button" onClick={() => setMessage(undefined)}>Dismiss</button>}
  </div>;
  const simulatedClock = s?.clock?.mode === 'simulated' ? resolveClock(s.profile.timezone, s.clock) : undefined;

  const currentProposal = s?.proposals.at(-1);
  const pendingProposal = currentProposal?.status === 'pending';
  const showAutoOnboarding = !!s && page === 'Today' && !skippedOnboarding[s.semester.id] && (s.courses.length === 0 || !!activeOnboarding[s.semester.id]);
  const isOnboardingView = page === 'Onboarding' || showAutoOnboarding;

  let dialogContent: ReactNode;
  let dialogTitle = '';
  if (s && dialog?.kind === 'quick') {
    dialogTitle = 'Quick actions';
    dialogContent = <QuickActions actions={actions}/>;
  } else if (s && dialog?.kind === 'event') {
    dialogTitle = dialog.entry.title;
    dialogContent = <EventDetails entry={dialog.entry} s={s} busy={busy} save={save} close={closeDialog}
      workflow={openWorkflow} editEvent={addEvent} openCourse={openCourse}/>;
  } else if (s && dialog?.kind === 'workflow') {
    const current = dialog.workflow.view === 'review' && (dialog.workflow.id
      ? s.proposals.find(item => item.id === dialog.workflow.id) : currentProposal);
    dialogTitle = current && current.status === 'applied' ? 'Calendar update'
      : dialog.workflow.view === 'commitments' && dialog.workflow.start?.commitmentId ? 'Edit event'
      : dialog.workflow.view === 'commitments' && dialog.workflow.start?.category === 'work' ? 'Add work shift'
      : dialog.workflow.view === 'plan' && !s.sessions.length ? 'Explore study planning'
      : workflowTitles[dialog.workflow.view];
    dialogContent = <WorkflowContent
      s={s}
      busy={busy}
      save={save}
      workflow={dialog.workflow}
      open={setWorkflow}
      close={closeDialog}
      finishCheckIn={timer.complete}
      openSettings={() => { closeDialog(); go('Settings'); }}
    />;
  } else if (s && dialog?.kind === 'new-semester') {
    dialogTitle = 'Start a new semester';
    dialogContent = <form className="edit-form" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      switchSemester('', async () => (await services.createSemester({
        label: String(form.get('label')),
        start: String(form.get('start')),
        end: String(form.get('end'))
      })).id);
    }}>
      <p className="quiet">Creates a fresh semester workspace. Your existing semesters stay safely preserved.</p>
      <label>Semester name<input name="label" maxLength={80} required placeholder="Winter 2027" autoFocus/></label>
      <div className="form-grid">
        <label>First day<input name="start" type="date" required/></label>
        <label>Last day<input name="end" type="date" required/></label>
      </div>
      <div className="form-actions">
        <button disabled={busy}>Create &amp; open semester</button>
        <button type="button" className="secondary" onClick={closeDialog}>Cancel</button>
      </div>
    </form>;
  }

  return <div className="workspace-shell">
    <a className="skip-link" href="#workspace-main">Skip to main content</a>
    <header className="workspace-top">
      <div className="brand-group">
        <button className="workspace-brand" aria-label="Motion home" onClick={() => go('Today')}>
          <span className="brand-mark" aria-hidden="true">M</span>
          <span>Motion<span className="brand-dot">.</span></span>
        </button>
        {s && <select
          className="semester-select"
          aria-label="Active semester"
          disabled={busy}
          value={s.semester.id}
          onChange={event => {
            if (event.target.value === '__new__') {
              navigate(() => setDialog({ kind: 'new-semester' }));
            } else {
              switchSemester(event.target.value);
            }
          }}
        >
          {(semesters.data || [s.semester]).map(item => <option value={item.id} key={item.id}>{item.label}</option>)}
          <option value="__new__">+ New semester…</option>
        </select>}
      </div>
      <nav className="primary-nav" aria-label="Main navigation">
        {pages.map(item => <button
          key={item}
          aria-current={(item === page || ((page === 'Import' || page === 'Timetable import') && item === 'Courses') || (isOnboardingView && item === 'Today')) ? 'page' : undefined}
          onClick={() => {
            if (s && item !== 'Today' && (s.courses.length === 0 || activeOnboarding[s.semester.id])) {
              setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
              setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            }
            go(item);
          }}
        >{item}</button>)}
      </nav>
      <button className="secondary quick-trigger" aria-keyshortcuts="Control+K Meta+K" disabled={!s || busy} onClick={() => setDialog({ kind: 'quick' })}>
        Quick actions <kbd aria-hidden="true">Ctrl K</kbd>
      </button>
    </header>

    <main id="workspace-main" ref={main} tabIndex={-1}>
      {simulatedClock && (
        <div className="simulation-banner" role="status" aria-label="Simulated clock active">
          <span>
            <strong>Simulated clock:</strong> {longDate(simulatedClock.date)} · {clockLabel(simulatedClock.minutes)} ({simulatedClock.timezone})
          </span>
          <div className="form-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => {
              void save(() => services.setSimulatedClock({ now: null }), 'Returned to live clock.').then(() => setCalendarDate('')).catch(() => {});
            }}>Reset to live</button>
            <button type="button" className="text-button" onClick={() => go('Settings')}>Clock settings</button>
          </div>
        </div>
      )}
      {!dialog && status && <div className="workspace-toast">{status}</div>}
      {context.isError && <div className="notice" role="alert">
        {context.error.message}
        <button className="text-button" onClick={() => void context.refetch()}>Retry</button>
      </div>}
      {!s && !context.isError && <p className="loading-workspace" role="status"><span className="spinner" aria-hidden="true"/> Loading workspace…</p>}
      {s && editor && <div className={'page-content ' + (page === 'Calendar' ? 'wide-page' : '')} key={s.semester.id + ':' + editorEpoch}>
        {isOnboardingView && <OnboardingFlow
          editor={editor}
          mode="onboarding"
          onComplete={() => {
            setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
            setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            setCalendarDate(s.today);
            go('Calendar');
          }}
          onAddManual={() => {
            setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
            setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            openCourse({ ...defaultCourse, adding: true });
          }}
          onSkip={() => {
            setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
            setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            setCalendarDate(s.today);
            go('Calendar');
          }}
        />}

        {!isOnboardingView && page === 'Today' && <Today
          s={s}
          openWorkflow={openWorkflow}
          selectEntry={selectEntry}
          goCalendar={() => { setCalendarDate(s.today); go('Calendar'); }}
          startOnboarding={() => {
            setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
            go('Onboarding');
          }}
          addCourseManual={() => openCourse({ ...defaultCourse, adding: true })}
          editAvailability={() => go('Settings')}
          inviteDismissed={!!dismissedInvite[s.semester.id]}
          dismissInvite={() => setDismissedInvite(prev => ({ ...prev, [s.semester.id]: true }))}
          confirmStudy={confirmStudyDirect}
          changeStudy={changeStudyDirect}
          dismissStudy={dismissStudyDirect}
          justConfirmedId={justConfirmedId}
          addStudyBlock={addStudyBlock}
          save={save}
          busy={busy}
        />}

        {page === 'Calendar' && <>
          {pendingProposal && <div className="calendar-alert">
            <button className="text-button" onClick={() => openWorkflow({ view: 'review' })}>Review suggested changes</button>
          </div>}
          <Planner
            s={s}
            date={date}
            setDate={setCalendarDate}
            addEvent={addEvent}
            addStudyBlock={addStudyBlock}
            selectEntry={selectEntry}
            moveStudy={moveStudyDirect}
            resizeStudy={resizeStudyDirect}
            confirmStudy={confirmStudyDirect}
            changeStudy={changeStudyDirect}
            dismissStudy={dismissStudyDirect}
            justConfirmedId={justConfirmedId}
            sessionControls={(s.courses.length > 0 || timer.current)
              ? <StudySessionControls session={timer} busy={busy} open={() => openWorkflow({ view: 'check-in' })}/>
              : undefined}
            explorePlanning={() => openWorkflow({ view: 'plan' })}
            inviteDismissed={!!dismissedInvite[s.semester.id]}
            dismissInvite={() => setDismissedInvite(prev => ({ ...prev, [s.semester.id]: true }))}
            startOnboarding={() => {
              setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
              go('Onboarding');
            }}
          />
        </>}

        {page === 'Courses' && <CourseWorkspace
          {...editor}
          selection={course}
          select={openCourse}
          grade={openGrade}
          openWorkload={id => openWorkflow({ view: 'workload', id })}
          openTimetableImport={() => go('Timetable import')}
        />}

        {page === 'Timetable import' && <section className="workspace-page import-page">
          <div className="page-heading"><h1 tabIndex={-1}>Import timetable</h1><button className="secondary" onClick={()=>go('Courses')}>Back to courses</button></div>
          <TimetableImport s={s} save={save} onDone={()=>{setCalendarDate(s.today);go('Calendar');}}/>
        </section>}

        {page === 'Progress' && <Progress
          s={s}
          grade={openGrade}
          report={() => openWorkflow({ view: 'log' })}
          openCourse={id => openCourse({ id, section: 'Study target' })}
        />}

        {page === 'Settings' && <Settings
          editor={editor}
          createSemester={(label, start, end) =>
            switchSemester('', async () => (await services.createSemester({ label, start, end })).id)}
        />}

        {page === 'Import' && <section className="workspace-page import-page">
          <SetupUpload
            {...editor}
            onImported={id => openCourse({ id, section: 'Assessments' })}
            onAddManual={() => openCourse({ ...defaultCourse, adding: true })}
            onBack={() => go('Courses')}
          />
        </section>}
      </div>}
    </main>

    {dialog && dialogContent && <WorkspaceDialog
      title={dialogTitle}
      close={closeDialog}
      className={dialog.kind === 'quick' ? 'quick-dialog' : dialog.kind === 'workflow' && dialog.workflow.view === 'review' ? 'review-dialog' : ''}
    >
      {status}
      {dialog.kind === 'workflow' ? <div key={dialog.workflow.view + ':' + (dialog.workflow.id || '')}>{dialogContent}</div> : dialogContent}
    </WorkspaceDialog>}

    {pending && <WorkspaceDialog title="Save your changes?" className="guard-dialog" close={() => { afterSave.current = null; setPending(null); }}>
      <p>You have an unfinished draft.</p>
      {guardError && <p role="alert">{guardError}</p>}
      <div className="form-actions">
        <button disabled={busy} onClick={() => {
          const owner = draftOwners.current[0];
          const form = document.getElementById(owner);
          if (!(form instanceof HTMLFormElement)) { setGuardError('Return to the draft to finish saving.'); return; }
          const submitter = form.querySelector<HTMLButtonElement>('button[data-confirm-import]');
          if (submitter?.disabled) { setGuardError('Finish the required syllabus details before saving.'); return; }
          const invalid = form.querySelector<HTMLElement>(':is(input, select, textarea):invalid');
          if (invalid) {
            setPending(null);
            for (let parent = invalid.parentElement; parent && parent !== form; parent = parent.parentElement) {
              if (parent instanceof HTMLDetailsElement) parent.open = true;
            }
            requestAnimationFrame(() => { invalid.focus(); form.reportValidity(); });
            return;
          }
          afterSave.current = { owner, next: pending };
          if (owner === 'syllabus-draft' && !submitter) setPending(null);
          form.requestSubmit(submitter || undefined);
        }}>Save &amp; continue</button>
        <button className="secondary" disabled={busy} onClick={() => {
          draftOwners.current = []; setChanged(false); setEditorEpoch(value => value + 1);
          afterSave.current = null; setPending(null); pending();
        }}>Discard draft</button>
        <button className="text-button" disabled={busy} onClick={() => { afterSave.current = null; setPending(null); }}>Stay</button>
      </div>
    </WorkspaceDialog>}
  </div>;
}

function QuickActions({ actions }: { actions: [string, () => void][] }) {
  const [query, setQuery] = useState('');
  const matches = actions.filter(([label]) => query.trim().toLowerCase().split(/ +/).every(word => label.toLowerCase().includes(word)));
  return <form onSubmit={event => { event.preventDefault(); matches[0]?.[1](); }}>
    <label className="sr-only" htmlFor="action-search">Search actions</label>
    <input id="action-search" type="search" placeholder="Search actions" autoFocus value={query} onChange={event => setQuery(event.target.value)}/>
    <ul className="quick-results">{matches.map(([label, action]) => (
      <li key={label}><button type="button" className="text-button" onClick={action}>{label}<span aria-hidden="true">›</span></button></li>
    ))}</ul>
    {!matches.length && <p role="status">No matching actions.</p>}
  </form>;
}
