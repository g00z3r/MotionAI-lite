import { displayCourseCode } from '../../../shared/courseIdentity';
import { formatApplicationMessage } from '../../../shared/presentationDates';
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
import { ClockPlayback } from './ClockPlayback';
import { syncLegacySystemTheme } from './theme';
import { SemesterSetupFields, selectedSchoolDates } from './SemesterSetupFields';
import { SemesterPicker } from './SemesterPicker';
import { WorkspaceDialog } from './WorkspaceDialog';
import { Connections, Progress, Settings, Today } from './WorkspacePages';
import type { CalendarEntry } from './calendarLayout';
import { clockLabel, clockMinute, clockValue, dateInput, longDate, timestamp } from './workspaceDates';
import { initialCalendarDate, resolveClock } from '../../../shared/clock';
import { academicDeadlines } from '../../../shared/academicCalendar';
import { instant } from '../../../shared/calendarTime';
import type { SaveCalendarDraft } from './CalendarDraft';
import { ReadingWeekReview } from './ReadingWeekReview';
import { loadUnifiedDraft } from './syllabusDraftStorage';
import { motionDesktop } from './desktop';

const pages = ['Today', 'Calendar', 'Courses', 'Progress', 'Connections', 'Settings'] as const;
type Page = typeof pages[number] | 'Import' | 'Timetable import' | 'Onboarding';
type Dialog =
  | { kind: 'quick' }
  | { kind: 'clock' }
  | { kind: 'event'; entry: CalendarEntry }
  | { kind: 'workflow'; workflow: Workflow }
  | { kind: 'semesters' }
  | { kind: 'new-semester' };
type Message = { text: string; tone: 'busy' | 'error' | 'success'; undo?: UndoAction };
const defaultCourse: CourseSelection = { id: '', section: 'Assessments' };

export default function App() {
  const client = useQueryClient();
  const [requestedPage, setPage] = useState<Page>();
  const [navExpanded, setNavExpanded] = useState(() => localStorage.getItem('motion-nav-expanded') === 'true');
  const [checkedDraftFor, setCheckedDraftFor] = useState('');
  const [connectionsTab, setConnectionsTab] = useState<'school' | 'updates'>('school');
  const [calendarDate, setCalendarDate] = useState('');
  const [justConfirmedId, setJustConfirmedId] = useState<string | null>(null);
  const [dismissedPreviews, setDismissedPreviews] = useState<string[]>([]);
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
  const checkingLanding = !!s?.courses.length && !requestedPage && checkedDraftFor !== s.semester.id;
  const page = requestedPage ?? 'Today';
  const preview = useQuery({
    queryKey: ['study-preview', s?.semester.id, s?.revision, s?.today],
    queryFn: () => services.getStudyPreview({}),
    enabled: !!s?.courses.length && !s.availability.length && !s.profile.studyPlanning?.availabilityConfirmed &&
      (!s.profile.studyPlanning || s.profile.studyPlanning.mode === 'timed') && (page === 'Today' || page === 'Calendar'),
    staleTime: 60_000
  });
  const previews = (preview.data ?? []).filter(item => !dismissedPreviews.includes(item.id));

  useEffect(() => {
    if (!s?.semester.id) return;
    const sync = () => { void services.syncConnections({ auto:true }).catch(() => {}); };
    const timer = window.setInterval(sync, 60_000);
    sync();
    return () => window.clearInterval(timer);
  }, [s?.semester.id]);

  useEffect(() => {
    if (s && s.courses.length === 0 && !skippedOnboarding[s.semester.id] && !activeOnboarding[s.semester.id]) {
      setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
    }
  }, [s?.semester.id, s?.courses.length]);

  useEffect(() => {
    const id = s?.semester.id;
    if (!id) return;
    let current = true;
    void loadUnifiedDraft(id).then(draft => {
      if (current && draft && (draft.timetableFiles.length || draft.timetableMeetings.length || draft.syllabusFiles.length)) {
        setActiveOnboarding(previous => ({ ...previous, [id]: true }));
      }
    }).catch(() => {}).finally(() => {
      if (current) setCheckedDraftFor(id);
    });
    return () => { current = false; };
  }, [s?.semester.id]);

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
    if (!s || s.clock?.mode === 'simulated' || s.profile.studyPlanning?.mode !== 'timed' ||
        !s.profile.studyPlanning.availabilityConfirmed || s.legacyStudyPlan || dirty || busy || dialog) return;
    void services.extendStudyPlan({}).then(result => {
      if (result.extended) void client.invalidateQueries({ queryKey: ['context'] });
    }).catch(() => {});
  }, [s?.semester.id, s?.today, s?.profile.studyPlanning?.mode, s?.profile.studyPlanning?.availabilityConfirmed,
    s?.clock?.mode, s?.legacyStudyPlan, dirty, busy, dialog, client]);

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
  function openAssessment(courseId: string, assessmentId: string) {
    openCourse({ id: courseId, section: 'Assessments', assessmentId });
  }
  function openConnections(tab: 'school' | 'updates' = 'school') {
    setConnectionsTab(tab);
    go('Connections');
  }
  function addEvent(start: EventStart) { openWorkflow({ view: start.category === 'timeOff' ? 'time-off' : 'commitments', start }); }
  function addStudyBlock(studyStart: StudyBlockStart) { openWorkflow({ view: 'study-block', studyStart }); }
  const saveDraft: SaveCalendarDraft = async draft => {
    if (!s) return;
    const start = new Date(instant(draft.date, draft.start, s.profile.timezone)).toISOString();
    const end = new Date(instant(draft.date, draft.end, s.profile.timezone)).toISOString();
    if (draft.study) {
      const { courseId, assessmentId } = draft.study;
      let createdId = '';
      return save(async () => {
        const result = await services.createStudyBlock({ date: draft.date, start, end, title: draft.title,
          blockKind: 'dedicated', courseId, assessmentId, reserved: true });
        createdId = result.created[0].id;
      }, 'Study block added.', { run: async () => { await services.deleteStudyBlock({ sessionId: createdId }); } });
    }
    let applied = false;
    await save(async () => {
      const result = await services.previewCommitmentChange({ kind: 'add', title: draft.title, start, end, applyIfUnchanged: true });
      applied = result.status === 'applied';
    }, () => applied ? 'Event added.' : 'Changes ready to review.');
    if (!applied) openWorkflow({ view: 'review' });
  };
  function editPreview(id: string, target?: { date: string; start: number; end: number }, selection?: ChangeSelection) {
    const suggestion = previews.find(item => item.id === id && item.mode === 'timed');
    if (!s || !suggestion || suggestion.mode !== 'timed') return false;
    const start = clockMinute(dateInput(suggestion.start, s.profile.timezone).slice(11));
    const courseId = selection?.kind === 'general' ? undefined : selection?.rec.courseId ?? suggestion.courseId;
    addStudyBlock({
      date: target?.date ?? suggestion.date, minute: target?.start ?? start,
      endMinute: target?.end ?? start + suggestion.durationMinutes, courseId,
      assessmentId: selection ? (selection.kind === 'task' ? selection.rec.assessmentId : undefined) : suggestion.assessmentId,
      title: selection?.kind === 'general' ? 'Study time' : selection?.rec.title ?? suggestion.title
    });
    return true;
  }
  function moveStudyDirect(id: string, targetDate: string, startMinute: number, endMinute: number) {
    if (!s) return;
    if (editPreview(id, { date: targetDate, start: startMinute, end: endMinute })) return;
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
    if (editPreview(id, { date: targetDate, start: startMinute, end: endMinute })) return;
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
    const suggestion = previews.find(item => item.id === id);
    if (suggestion?.mode === 'timed') {
      let createdId = '';
      void save(async () => {
        const result = await services.createStudyBlock({ date: suggestion.date, start: suggestion.start, end: suggestion.end,
          blockKind: suggestion.courseId ? 'dedicated' : 'general', courseId: suggestion.courseId || undefined,
          assessmentId: suggestion.assessmentId, title: suggestion.title, reserved: true });
        createdId = result.created[0].id;
      }, 'Study block confirmed.', { run: async () => { await services.deleteStudyBlock({ sessionId: createdId }); } }).catch(() => {});
      return;
    }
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
    if (editPreview(id, undefined, selection)) return;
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
      `Changed suggestion to ${displayCourseCode(rec.courseCode)} · ${rec.title}.`,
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
    if (previews.some(item => item.id === id)) {
      setDismissedPreviews(previous => [...previous, id]);
      setMessage({ tone: 'success', text: 'Suggestion dismissed.',
        undo: { run: async () => { setDismissedPreviews(previous => previous.filter(item => item !== id)); } } });
      return;
    }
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
    if (entry.preview && editPreview(entry.id)) return;
    navigate(() => { setMessage(undefined); setDialog({ kind: 'event', entry }); });
  }
  function openGrade(id?: string) { openWorkflow({ view: 'grades', id }); }
  function switchSemester(id: string, create?: () => Promise<string>) {
    navigate(() => {
      void save(async () => {
        await client.cancelQueries();
        const selected = await services.selectSemester({ id: create ? await create() : id });
        if (create) sessionStorage.setItem('motion-term-dates:' + selected.semester.id, 'confirmed');
        term.current = selected.semester.id;
        setActiveSemester(selected.semester.id);
        client.setQueryData(['context'], selected);
        await client.invalidateQueries({ queryKey: ['semesters'] });
        setCourse(defaultCourse);
        setCalendarDate('');
        setDialog(undefined);
        setPage(selected.courses.length ? undefined : 'Today');
      }, create ? 'New semester created.' : 'Semester opened.').catch(() => {});
    });
  }

  const editor: EditorProps | undefined = s && {
    s, save, dirty: setDirty, isDirty: dirty, openImport: () => go('Import'),
    refresh: async () => { await context.refetch({ throwOnError: true }); }
  };
  const date = calendarDate || (s ? initialCalendarDate(s.today, s.semester) : '');
  const actions: [string, () => void][] = [
    ['Add an event', () => addEvent({ date })],
    ['Update progress', () => openWorkflow({ view: 'progress' })],
    ['Add a study block', () => addStudyBlock({ date })],
    ['Study hours and suggestions', () => openWorkflow({ view: 'study-hours' })],
    ['Record a grade', () => openGrade()],
    ['Preview future days with timelapse', () => navigate(() => setDialog({ kind: 'clock' }))],
    ['Add a work shift', () => addEvent({ date, category: 'work' })],
    ['Book time off', () => addEvent({ date, category: 'timeOff' })],
    ['Log a study session', () => openWorkflow({ view: 'log' })],
    ['Log multiple sessions', () => openWorkflow({ view: 'check-in' })],
    ['Manage existing events', () => openWorkflow({ view: 'commitments' })],
    ['Preview a study plan', () => openWorkflow({ view: 'plan' })],
    ['Take a day off study', () => openWorkflow({ view: 'study-day-off' })],
    ['Open advanced settings', () => go('Settings')],
    ['Upload syllabi', () => go(s && !s.courses.length ? 'Onboarding' : 'Import')],
    ['Add a course manually', () => openCourse({ ...defaultCourse, adding: true })],
    ['Review suggested changes', () => openWorkflow({ view: 'review' })],
    ['Start a new semester', () => navigate(() => setDialog({ kind: 'new-semester' }))]
  ];

  const status = message && <div className={'workspace-message message-' + message.tone} role={message.tone === 'error' ? 'alert' : 'status'}>
    {message.tone === 'busy' && <span className="spinner" aria-hidden="true"/>}<span>{formatApplicationMessage(message.text)}</span>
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
  let dialogFooter: ReactNode;
  let dialogTitle = '';
  if (s && dialog?.kind === 'quick') {
    dialogTitle = 'Quick actions';
    const code = (courseId: string) => displayCourseCode(s.courses.find(course => course.id === courseId)?.code);
    const assessmentActions: [string, () => void][] = [
      ...academicDeadlines(s).filter(item => item.gradePercent === null).map((item): [string, () => void] => [
        `Update progress · ${code(item.courseId)} · ${item.title}`, () => openWorkflow({ view: 'progress', id: item.id })
      ]),
      ...s.assessments.map((item): [string, () => void] => [
        `Record grade · ${code(item.courseId)} · ${item.title}`, () => openGrade(item.id)
      ])
    ];
    dialogContent = <QuickActions actions={actions} assessmentActions={assessmentActions}/>;
  } else if (s && dialog?.kind === 'clock') {
    dialogTitle = 'Preview future days';
    dialogContent = <ClockPlayback key={s.semester.id} s={s}/>;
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
      openSettings={() => { closeDialog(); go('Settings'); }}
    />;
  } else if (s && dialog?.kind === 'semesters') {
    dialogTitle = 'Semesters';
    dialogContent = <SemesterPicker options={semesters.data || [s.semester]} current={s.semester.id} busy={busy}
      select={id => id === s.semester.id ? closeDialog() : switchSemester(id)}/>;
    dialogFooter = <button type="button" disabled={busy} onClick={() => setDialog({ kind: 'new-semester' })}>
      <span aria-hidden="true">+</span> New semester
    </button>;
  } else if (s && dialog?.kind === 'new-semester') {
    dialogTitle = 'Start a new semester';
    dialogContent = <form className="edit-form" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      switchSemester('', async () => (await services.createSemester({
        label: String(form.get('label')),
        start: String(form.get('start')),
        end: String(form.get('end')), schoolDates: selectedSchoolDates(form)
      })).id);
    }}>
      <SemesterSetupFields autoFocus/>
      <div className="form-actions">
        <button disabled={busy}>Create &amp; open semester</button>
        <button type="button" className="secondary" onClick={closeDialog}>Cancel</button>
      </div>
    </form>;
  }

  return <div className="workspace-shell" data-nav-expanded={navExpanded} data-workspace-page={isOnboardingView ? 'Onboarding' : page}>
    <a className="skip-link" href="#workspace-main">Skip to main content</a>
    <div className="workspace-top">
      <div className="brand-group">
        <button type="button" className="workspace-brand" title="Motion home" aria-label="Motion home"
          onClick={() => go('Today')}>
          <span className="brand-mark" aria-hidden="true"/>
          <span className="brand-wordmark" aria-hidden="true">Motion</span>
        </button>
        <button type="button" className="secondary rail-toggle" aria-controls="workspace-navigation" aria-expanded={navExpanded}
          aria-label={navExpanded ? 'Collapse navigation' : 'Expand navigation'}
          title={navExpanded ? 'Collapse navigation' : 'Expand navigation'}
          onClick={() => {
            localStorage.setItem('motion-nav-expanded', String(!navExpanded));
            setNavExpanded(!navExpanded);
          }}><span aria-hidden="true"/></button>
      </div>
      <nav className="primary-nav" id="workspace-navigation" aria-label="Main navigation">
        {pages.map(item => <button
          key={item}
          type="button"
          data-nav={item.toLowerCase()}
          aria-label={item}
          title={item}
          aria-current={(item === page || ((page === 'Import' || page === 'Timetable import') && item === 'Courses') || (isOnboardingView && item === 'Today')) ? 'page' : undefined}
          onClick={() => {
            if (s && item !== 'Today' && (s.courses.length === 0 || activeOnboarding[s.semester.id])) {
              setActiveOnboarding(prev => ({ ...prev, [s.semester.id]: false }));
              setSkippedOnboarding(prev => ({ ...prev, [s.semester.id]: true }));
            }
            go(item);
          }}
        ><span className={'nav-mark nav-mark-' + item.toLowerCase()} aria-hidden="true"><NavIcon page={item}/></span><span className="nav-caption">{item}</span></button>)}
      </nav>
    </div>

    <main id="workspace-main" ref={main} tabIndex={-1}>
      <header className="workspace-bar">
        <button type="button" className="secondary quick-trigger" aria-label="Quick actions" aria-keyshortcuts="Control+K Meta+K"
          disabled={!s || busy} onClick={() => setDialog({ kind: 'quick' })}>
          <span className="search-mark" aria-hidden="true"/><span>Search actions</span><kbd aria-hidden="true">Ctrl K</kbd>
        </button>
        {s && <button type="button" className="secondary semester-select" aria-label="Active semester" title={s.semester.label}
          aria-haspopup="dialog" disabled={busy} onClick={() => navigate(() => setDialog({ kind: 'semesters' }))}>
          <span className="semester-mark" aria-hidden="true"/>
          <span className="semester-label">{s.semester.label}</span>
          <span className="disclosure-chevron" aria-hidden="true"/>
        </button>}
      </header>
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
      {checkingLanding && <p className="loading-workspace" role="status"><span className="spinner" aria-hidden="true"/> Opening workspace…</p>}
      {s && editor && !checkingLanding && <div className={'page-content ' + (page === 'Calendar' ? 'wide-page' : '')} key={s.semester.id + ':' + editorEpoch + ':' + page}>
        {isOnboardingView && <OnboardingFlow
          editor={editor}
          mode="onboarding"
          datesAlreadySet={sessionStorage.getItem('motion-term-dates:' + s.semester.id) === 'confirmed'}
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
          confirmStudy={confirmStudyDirect}
          changeStudy={changeStudyDirect}
          dismissStudy={dismissStudyDirect}
          justConfirmedId={justConfirmedId}
          addStudyBlock={addStudyBlock}
          save={save}
          previews={previews}
          busy={busy}
          openConnections={openConnections}
          openAssessment={openAssessment}
        />}

        {page === 'Calendar' && <>
          <ReadingWeekReview key={s.semester.id} s={s} save={save} busy={busy}/>
          {pendingProposal && <div className="calendar-alert">
            <button className="text-button" onClick={() => openWorkflow({ view: 'review' })}>Review suggested changes</button>
          </div>}
          <Planner
            s={s}
            date={date}
            setDate={setCalendarDate}
            addEvent={addEvent}
            addStudyBlock={addStudyBlock}
            saveDraft={saveDraft}
            previews={previews}
            selectEntry={selectEntry}
            moveStudy={moveStudyDirect}
            resizeStudy={resizeStudyDirect}
            confirmStudy={confirmStudyDirect}
            changeStudy={changeStudyDirect}
            dismissStudy={dismissStudyDirect}
            justConfirmedId={justConfirmedId}
            reviewStudyPlan={() => openWorkflow({ view: 'plan' })}
            reviewStudyDayOff={() => openWorkflow({ view: 'study-day-off' })}
            editStudyHours={() => openWorkflow({ view: 'study-hours' })}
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
          openProgress={id => openWorkflow({ view: 'progress', id })}
          openTimetableImport={() => go('Timetable import')}
        />}

        {page === 'Timetable import' && <section className="workspace-page import-page">
          <div className="page-heading"><h1 tabIndex={-1}>Import timetable</h1><button className="secondary" onClick={()=>go('Courses')}>Back to courses</button></div>
          <TimetableImport s={s} save={save} onDone={()=>{setCalendarDate(s.today);go('Calendar');}}/>
        </section>}

        {page === 'Progress' && <Progress
          s={s}
          grade={openGrade}
          report={() => openWorkflow({ view: 'progress' })}
          openCourse={id => openCourse({ id, section: 'Study target' })}
        />}

        {page === 'Connections' && <Connections key={s.semester.id + ':' + connectionsTab} editor={editor} busy={busy} initialTab={connectionsTab}
          openTimetable={() => go('Timetable import')} openAssessment={openAssessment}/>}
        {page === 'Settings' && <Settings
          editor={editor}
          openConnections={() => openConnections()}
            createSemester={semester =>
              switchSemester('', async () => (await services.createSemester(semester)).id)}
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
      footer={dialogFooter}
      className={dialog.kind === 'quick' ? 'quick-dialog' : dialog.kind === 'semesters' ? 'semesters-dialog'
        : dialog.kind === 'workflow' && dialog.workflow.view === 'review' ? 'review-dialog' : ''}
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

function QuickActions({ actions, assessmentActions }: {
  actions: [string, () => void][]; assessmentActions: [string, () => void][];
}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(false);
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length ? [...actions, ...assessmentActions]
    .filter(([label]) => words.every(word => label.toLowerCase().includes(word))).slice(0, 20) : actions;
  const visible = words.length || expanded ? matches : matches.slice(0, 6);
  return <form onSubmit={event => { event.preventDefault(); matches[0]?.[1](); }}>
    <label className="dialog-search">
      <span className="search-mark" aria-hidden="true"/>
      <span className="sr-only">Search actions</span>
      <input type="search" placeholder="Search actions" value={query} onChange={event => setQuery(event.target.value)}/>
    </label>
    <ul className="quick-results">{visible.map(([label, action], index) => (
      <li key={label + index}><button type="button" className="text-button" onClick={action}>{label}<span className="disclosure-chevron row-chevron" aria-hidden="true"/></button></li>
    ))}</ul>
    {!words.length && <button type="button" className="text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? 'Show fewer actions' : 'Show all actions'}
    </button>}
    {!matches.length && <p role="status">No matching actions.</p>}
  </form>;
}

function NavIcon({ page }: { page: typeof pages[number] }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: '0 0 20 20',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.65,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true as const
  };
  switch (page) {
    case 'Today':
      return <svg {...common}>
        <rect x="3" y="3" width="5.5" height="5.5" rx="1.5"/>
        <rect x="11.5" y="3" width="5.5" height="5.5" rx="1.5"/>
        <rect x="3" y="11.5" width="5.5" height="5.5" rx="1.5"/>
        <rect x="11.5" y="11.5" width="5.5" height="5.5" rx="1.5"/>
      </svg>;
    case 'Calendar':
      return <svg {...common}>
        <rect x="2.75" y="4.25" width="14.5" height="13" rx="2.5"/>
        <path d="M2.75 8.5h14.5M6.5 2.5v3M13.5 2.5v3"/>
      </svg>;
    case 'Courses':
      return <svg {...common}>
        <path d="M4.25 3.5h9.5a2 2 0 0 1 2 2v11a1.5 1.5 0 0 1-1.5 1.5h-10a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"/>
        <path d="M7.25 3.5v14.5"/>
      </svg>;
    case 'Progress':
      return <svg {...common}>
        <circle cx="10" cy="10" r="7.25"/>
        <path d="M10 6v4.25l3 1.75"/>
      </svg>;
    case 'Connections':
      return <svg {...common}>
        <path d="M8.25 11.75 11.75 8.25"/>
        <path d="M6.5 9.25 5 10.75a3.18 3.18 0 0 0 4.5 4.5l1.5-1.5"/>
        <path d="M13.5 10.75 15 9.25a3.18 3.18 0 0 0-4.5-4.5L9 6.25"/>
      </svg>;
    case 'Settings':
      return <svg {...common}>
        <circle cx="10" cy="10" r="2.75"/>
        <path d="M10 2.75v1.6M10 15.65v1.6M2.75 10h1.6M15.65 10h1.6M4.87 4.87l1.13 1.13M14 14l1.13 1.13M15.13 4.87 14 6M6 14l-1.13 1.13"/>
      </svg>;
  }
}
