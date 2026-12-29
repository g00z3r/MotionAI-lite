import { dateRange, longDate, timeRange } from './workspaceDates';
import { WorkspaceDateField } from './WorkspaceDateField';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { activityLabels, classKinds, isClassKind } from '../../../shared/academicCalendar';
import { resolveCourseIdentity } from '../../../shared/courseIdentity';
import {
  findDuplicateSyllabus,
  hasDraftClassTimes,
  mergeTimetableMeetings,
  prepareUnifiedCommitData,
  reconcileSemesterDraft,
  type ClassConflictChoice,
  type OnboardingStage,
  type UnifiedDraftSnapshot,
  type UnifiedOnboardingPreferences
} from '../../../shared/semesterDraft';
import { defaultStudyPlanning, defaultStudyWorkload } from '../../../shared/studyWorkload';
import { StudyHoursFields } from './StudyHours';
import { resolutionTasks } from '../../../shared/syllabusResolution';
import { reviewIssues, reviewedSemesterBounds } from '../../../shared/syllabusReview';
import { timetableCodeKey, type TimetableExtraction, type TimetableMeeting } from '../../../shared/timetable';
import type { Availability, DraftActivity, StudentContext, SyllabusDraft, SyllabusResult } from '../../../shared/types';
import { callService, currentImporterVersion, services } from '../../api';
import type { EditorProps } from './Editors';
import { classWeekdays } from './RecurrenceFields';
import { SyllabusReview } from './SyllabusReview';
import { RegistrarDatePicker, selectedSchoolDates } from './SemesterSetupFields';
import { TimetableImage } from './TimetableImport';
import { TimetableFeed } from './CalendarIntegration';
import { LmsIntegration } from './LmsIntegration';
import { UnifiedAcademicReview } from './UnifiedAcademicReview';
import {
  discardCourseSetup,
  discardUnifiedDraft,
  loadCourseSetup,
  loadImportQueue,
  loadUnifiedDraft,
  readCourseSource,
  saveImportQueue,
  saveUnifiedDraft,
  type SavedCourseSetup,
  type SavedTimetableFile,
  type SavedUnifiedOnboardingDraft,
  type SavedUnifiedSyllabusItem,
  type SetupProgress
} from './syllabusDraftStorage';
import { monthDay } from './workspaceDates';

const MAX_SYLLABUS_BYTES = 10 * 1024 * 1024;
const MAX_TIMETABLE_BYTES = 8 * 1024 * 1024;
const ALLOWED_SYLLABUS_EXT = /\.(?:pdf|docx|txt)$/i;
const ALLOWED_TIMETABLE_ACCEPT = 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp,.pdf,.ics';
const isImageFile = (file: File) =>
  /^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name);
const isTimetableFile = (file: File) => isImageFile(file) || /\.(pdf|ics)$/i.test(file.name);
const cleanError = (failure: unknown, fallback: string) =>
  failure instanceof Error ? failure.message.replace(/^[A-Z_]+:\s*/, '') : fallback;

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const quickHoursPresets: readonly {
  id: 'later' | 'afternoons' | 'evenings' | 'mornings';
  label: string;
  description: string;
  windows: () => Availability[];
}[] = [
  { id: 'later', label: 'Set up later in Settings', description: 'Keep study hours blank for now — add them anytime.', windows: () => [] },
  {
    id: 'afternoons',
    label: 'Weekday afternoons',
    description: 'Mon–Fri, 2:00 PM – 5:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '14:00', endTime: '17:00' }))
  },
  {
    id: 'evenings',
    label: 'Weekday evenings',
    description: 'Mon–Fri, 6:00 PM – 9:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '18:00', endTime: '21:00' }))
  },
  {
    id: 'mornings',
    label: 'Weekday mornings',
    description: 'Mon–Fri, 9:00 AM – 12:00 PM',
    windows: () => [1, 2, 3, 4, 5].map(weekday => ({ id: crypto.randomUUID(), weekday, startTime: '09:00', endTime: '12:00' }))
  }
];

const pacePresets = [
  { label: 'Light · 6 hours / week', minutes: 360 },
  { label: 'Moderate · 10 hours / week', minutes: 600 },
  { label: 'Balanced · 12 hours / week', minutes: 720 },
  { label: 'Intensive · 20 hours / week', minutes: 1200 }
];

const UNIFIED_STEPS: readonly { id: OnboardingStage; label: string }[] = [
  { id: 'semester', label: 'Dates' },
  { id: 'timetable', label: 'Timetable' },
  { id: 'syllabi', label: 'Syllabi' },
  { id: 'review', label: 'Review' },
  { id: 'preferences', label: 'Finish' }
];

export function OnboardingFlow(props: {
  editor: EditorProps;
  mode: 'onboarding' | 'import';
  datesAlreadySet?: boolean;
  onComplete: (savedCourseIds: string[]) => void;
  onAddManual: () => void;
  onSkip: () => void;
}) {
  if (props.mode === 'import') {
    return <StandaloneSyllabusImport {...props} />;
  }
  return <UnifiedSemesterOnboarding {...props} />;
}

function UnifiedSemesterOnboarding({
  editor,
  onComplete,
  onSkip,
  datesAlreadySet = false
}: {
  editor: EditorProps;
  datesAlreadySet?: boolean;
  onComplete: (savedCourseIds: string[]) => void;
  onAddManual: () => void;
  onSkip: () => void;
}) {
  const { s, save, dirty, refresh } = editor;
  const semesterId = s.semester.id;

  const [draftLoaded, setDraftLoaded] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const [stage, setStage] = useState<OnboardingStage>(datesAlreadySet ? 'syllabi' : 'semester');
  const [semesterConfirmed, setSemesterConfirmed] = useState(datesAlreadySet);
  const [termLabel, setTermLabel] = useState(s.semester.label);
  const [termStart, setTermStart] = useState(s.semester.start);
  const [termEnd, setTermEnd] = useState(s.semester.end);
  const [savingTerm, setSavingTerm] = useState(false);
  const [useSemesterYear, setUseSemesterYear] = useState(false);

  // Unified timetable state
  const [timetableFiles, setTimetableFiles] = useState<SavedTimetableFile[]>([]);
  const [timetableMeetings, setTimetableMeetings] = useState<TimetableMeeting[]>([]);
  const [timetableSourceByMeetingId, setTimetableSourceByMeetingId] = useState<Record<string, string>>({});
  const [useSemesterDatesForTimetable, setUseSemesterDatesForTimetable] = useState(true);
  const [timetableNotice, setTimetableNotice] = useState('');
  const [showManualClassForm, setShowManualClassForm] = useState(false);
  const [manualDraft, setManualDraft] = useState<{
    code: string;
    name: string;
    kind: TimetableMeeting['kind'];
    section: string;
    day: number;
    start: string;
    end: string;
    location: string;
  }>({ code: '', name: '', kind: 'lecture', section: '', day: 1, start: '09:30', end: '10:20', location: '' });

  // Unified syllabus state
  const [syllabusFiles, setSyllabusFiles] = useState<SavedUnifiedSyllabusItem[]>([]);
  const [syllabusNotice, setSyllabusNotice] = useState('');
  const [draggingSyllabus, setDraggingSyllabus] = useState(false);
  const [draggingTimetable, setDraggingTimetable] = useState(false);
  const [inspectingSyllabusId, setInspectingSyllabusId] = useState<string | null>(null);

  // Cross-source conflict resolutions
  const [conflictResolutions, setConflictResolutions] = useState<Record<string, ClassConflictChoice>>({});

  // Preferences state
  const [prefs, setPrefs] = useState<UnifiedOnboardingPreferences>({
    hoursPreset: 'later',
    weeklyMinutes: s.profile.studyWorkload?.weeklyMinutes ?? defaultStudyWorkload.weeklyMinutes,
    studyPreference: s.profile.studyPreference
  });

  // Commit state
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState('');
  const [legacySetup, setLegacySetup] = useState<SavedCourseSetup>();

  const draftWrites = useRef(Promise.resolve());
  const writeGeneration = useRef(0);
  const timetableInputRef = useRef<HTMLInputElement>(null);
  const timetablePhotoRef = useRef<HTMLInputElement>(null);
  const syllabusInputRef = useRef<HTMLInputElement>(null);
  const syllabusInputId = useId();
  const timetableInputId = useId();

  // Keep local term inputs synced when semester changes externally before user edits.
  useEffect(() => {
    setTermLabel(s.semester.label);
    setTermStart(s.semester.start);
    setTermEnd(s.semester.end);
  }, [s.semester.id, s.semester.label, s.semester.start, s.semester.end]);

  // Restore unified semester draft from IndexedDB on mount.
  useEffect(() => {
    let active = true;
    void Promise.all([loadUnifiedDraft(semesterId), loadCourseSetup(semesterId)])
      .then(([saved, legacy]) => {
        if (!active) return;
        setLegacySetup(legacy);
        if (saved && saved.version === 1) {
          setStage(saved.stage);
          setSemesterConfirmed(!!saved.semesterConfirmed);
          setUseSemesterYear(!!saved.useSemesterYear);
          setTimetableFiles(
            saved.timetableFiles.map(f =>
              f.status === 'reading'
                ? { ...f, status: 'error', error: 'Reading was interrupted. Try the file again.' }
                : f
            )
          );
          setTimetableMeetings(saved.timetableMeetings || []);
          setTimetableSourceByMeetingId(saved.timetableSourceByMeetingId || {});
          setUseSemesterDatesForTimetable(saved.useSemesterDatesForTimetable ?? true);
          const restoredSyllabi = saved.syllabusFiles.map(f =>
            f.status === 'reading'
              ? { ...f, status: 'error' as const, error: 'Reading was interrupted. Try the file again.' }
              : f
          );
          setSyllabusFiles(restoredSyllabi);
          setConflictResolutions(saved.conflictResolutions || {});
          if (saved.preferences) {
            const previous = saved.preferences;
            const preset = quickHoursPresets.find(item => item.id === previous.hoursPreset && item.id !== 'later');
            setPrefs({ ...previous, studyHours: previous.studyHours ?? preset?.windows() });
          }

          // Automatically refresh untouched syllabus drafts created by an older importer version
          // so resuming an existing draft uses the newly built interpretation logic without
          // silently discarding manual student edits.
          const staleUntouched = restoredSyllabi.filter(
            f =>
              f.status === 'ready' &&
              !f.userEdited &&
              !f.progress &&
              (f.importerVersion ?? f.preview?.importerVersion) !== currentImporterVersion()
          );
          if (staleUntouched.length > 0) {
            setSyllabusNotice(
              `Refreshing ${staleUntouched.length} ${staleUntouched.length === 1 ? 'syllabus' : 'syllabi'} with updated importer…`
            );
            for (const item of staleUntouched) {
              void extractSingleSyllabusFile(item.id, item.file, false);
            }
          }
        }
      })
      .catch(() => {
        if (active) setStorageWarning(true);
      })
      .finally(() => {
        if (active) setDraftLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [semesterId]);

  // Persist unified draft automatically on every change.
  const hasAnyDraftData =
    semesterConfirmed ||
    stage !== 'semester' ||
    timetableFiles.length > 0 ||
    timetableMeetings.length > 0 ||
    syllabusFiles.length > 0;

  useEffect(() => {
    if (!draftLoaded) return;
    const generation = ++writeGeneration.current;
    const payload: SavedUnifiedOnboardingDraft | undefined = hasAnyDraftData
      ? {
          version: 1,
          semesterId,
          stage,
          semesterConfirmed,
          useSemesterYear,
          timetableFiles,
          timetableMeetings,
          timetableSourceByMeetingId,
          useSemesterDatesForTimetable,
          syllabusFiles,
          conflictResolutions,
          preferences: prefs
        }
      : undefined;

    draftWrites.current = draftWrites.current
      .catch(() => {})
      .then(async () => {
        if (generation !== writeGeneration.current) return;
        await saveUnifiedDraft(semesterId, payload);
        if (generation === writeGeneration.current) setStorageWarning(false);
      })
      .catch(() => {
        if (generation === writeGeneration.current) setStorageWarning(true);
      });
  }, [
    draftLoaded,
    hasAnyDraftData,
    semesterId,
    stage,
    semesterConfirmed,
    useSemesterYear,
    timetableFiles,
    timetableMeetings,
    timetableSourceByMeetingId,
    useSemesterDatesForTimetable,
    syllabusFiles,
    conflictResolutions,
    prefs
  ]);

  useEffect(() => {
    dirty(hasAnyDraftData && !inspectingSyllabusId && storageWarning, 'unified-onboarding');
    return () => {
      dirty(false, 'unified-onboarding');
    };
  }, [hasAnyDraftData, inspectingSyllabusId, storageWarning]);

  // Native clipboard paste for screenshots on the Timetable stage.
  useEffect(() => {
    if (stage !== 'timetable' || inspectingSyllabusId) return;
    function onPaste(event: ClipboardEvent) {
      if (
        event.defaultPrevented ||
        (event.target instanceof Element &&
          event.target.closest('textarea, input:not([type=file]), [contenteditable]:not([contenteditable=false])'))
      ) {
        return;
      }
      const clipboard = event.clipboardData;
      if (!clipboard) return;
      const items = [...clipboard.items]
        .flatMap(item => (item.kind === 'file' && item.type.startsWith('image/') ? [item.getAsFile()] : []))
        .filter((file): file is File => !!file);
      const images = items.length ? items : [...clipboard.files].filter(isImageFile);
      if (images.length) {
        event.preventDefault();
        addTimetableFiles(images);
      }
    }
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [stage, inspectingSyllabusId, draftLoaded]);

  // Compute reconciled unified view deterministically from the shared draft.
  const draftSnapshot: UnifiedDraftSnapshot = useMemo(
    () => ({
      semesterId,
      stage,
      semesterConfirmed,
      useSemesterYear,
      timetableSources: timetableFiles.map(f => ({
        id: f.id,
        filename: f.file.name,
        status: f.status,
        error: f.error,
        extraction: f.extraction
      })),
      timetableMeetings,
      timetableSourceByMeetingId,
      useSemesterDatesForTimetable,
      syllabusSources: syllabusFiles.map(f => ({
        id: f.id,
        filename: f.file.name,
        status: f.status,
        error: f.error,
        preview: f.preview,
        draft: f.draft,
        acceptedBounds: f.acceptedBounds
      })),
      conflictResolutions,
      preferences: prefs
    }),
    [
      semesterId,
      stage,
      semesterConfirmed,
      useSemesterYear,
      timetableFiles,
      timetableMeetings,
      timetableSourceByMeetingId,
      useSemesterDatesForTimetable,
      syllabusFiles,
      conflictResolutions,
      prefs
    ]
  );

  const reconciled = useMemo(
    () =>
      reconcileSemesterDraft(
        draftSnapshot,
        s.semester,
        s.courses,
        (s.syllabusImports || []).map(r => r.key)
      ),
    [draftSnapshot, s.semester, s.courses, s.syllabusImports]
  );

  // Known timetable course codes for showing "Matches timetable" badges on the Syllabi stage.
  const timetableCodeSet = useMemo(
    () =>
      new Set(
        timetableMeetings
          .filter(m => m.include && m.code.trim())
          .map(m => timetableCodeKey(m.code))
      ),
    [timetableMeetings]
  );

  // ---- Stage 1: Semester setup ----
  async function handleSemesterContinue(event: React.FormEvent) {
    event.preventDefault();
    if (!termLabel.trim() || !termStart || !termEnd || termStart > termEnd) return;
    const schoolDates = selectedSchoolDates(new FormData(event.currentTarget as HTMLFormElement));
    const changed =
      termLabel.trim() !== s.semester.label ||
      termStart !== s.semester.start ||
      termEnd !== s.semester.end || !!schoolDates;
    if (changed) {
      setSavingTerm(true);
      try {
        await save(
          () => services.updateSemester({ label: termLabel.trim(), start: termStart, end: termEnd, schoolDates }),
          'Semester dates saved.'
        );
      } catch {
        setSavingTerm(false);
        return;
      }
      setSavingTerm(false);
    }
    setSemesterConfirmed(true);
    setStage('timetable');
  }

  // ---- Stage 2: Timetable extraction & management ----
  async function extractSingleTimetableFile(fileId: string, file: File) {
    setTimetableFiles(prev =>
      prev.map(item => (item.id === fileId ? { ...item, file, status: 'reading', error: undefined } : item))
    );
    try {
      if (!isTimetableFile(file) || file.size === 0 || file.size > MAX_TIMETABLE_BYTES) {
        throw new Error('Choose a PNG, JPEG, WebP, PDF, or ICS file under 8 MB.');
      }
      const base64 = await readCourseSource(file);
      const extraction = await services.extractTimetable({ filename: file.name, base64 });
      setTimetableFiles(prev =>
        prev.map(item => (item.id === fileId ? { ...item, status: 'ready', extraction, error: undefined } : item))
      );
      setTimetableMeetings(prev => {
        // Remove any previous meetings belonging to this fileId (in case of Replace/Retry).
        const kept = prev.filter(m => timetableSourceByMeetingId[m.id] !== fileId);
        const { meetings, duplicateCount } = mergeTimetableMeetings(kept, extraction.meetings);
        if (duplicateCount > 0) {
          setTimetableNotice(
            `${duplicateCount} duplicate ${duplicateCount === 1 ? 'meeting was' : 'meetings were'} skipped automatically.`
          );
        }
        return meetings;
      });
      setTimetableSourceByMeetingId(prev => {
        const next = { ...prev };
        for (const [mId, fId] of Object.entries(next)) {
          if (fId === fileId) delete next[mId];
        }
        for (const m of extraction.meetings) {
          next[m.id] = fileId;
        }
        return next;
      });
    } catch (failure) {
      setTimetableFiles(prev =>
        prev.map(item =>
          item.id === fileId
            ? { ...item, status: 'error', error: cleanError(failure, 'Could not read this timetable file.') }
            : item
        )
      );
    }
  }

  function addTimetableFiles(incoming: FileList | File[]) {
    if (!draftLoaded) return;
    setTimetableNotice('');
    const list = Array.from(incoming).map(file => {
      if (/\.(png|jpe?g|webp|pdf|ics)$/i.test(file.name)) return file;
      const ext = file.type.split('/')[1] || 'png';
      return new File([file], `${file.name || 'Timetable screenshot'}.${ext}`, {
        type: file.type,
        lastModified: file.lastModified
      });
    });
    if (!list.length) return;
    const entries: SavedTimetableFile[] = [];
    for (const file of list) {
      // Detect exact duplicate file already uploaded.
      if (
        timetableFiles.some(
          existing =>
            existing.file.name === file.name &&
            existing.file.size === file.size &&
            existing.file.lastModified === file.lastModified &&
            existing.status !== 'error'
        )
      ) {
        setTimetableNotice(`${file.name} is already added.`);
        continue;
      }
      entries.push({ id: crypto.randomUUID(), file, status: 'reading' });
    }
    if (!entries.length) return;
    setTimetableFiles(prev => [...prev, ...entries].slice(0, 12));
    for (const entry of entries) {
      void extractSingleTimetableFile(entry.id, entry.file);
    }
  }

  function addTimetableFeed(extraction: TimetableExtraction) {
    if (!draftLoaded || timetableFiles.length >= 12) return;
    const id = crypto.randomUUID();
    const file = new File([], 'Class schedule link.ics', { type: 'text/calendar' });
    const known = new Set(timetableMeetings.map(row => row.id));
    const merged = mergeTimetableMeetings(timetableMeetings, extraction.meetings);
    const added = merged.meetings.filter(row => !known.has(row.id));
    setTimetableFiles(previous => [...previous, { id, file, status: 'ready', extraction }]);
    setTimetableMeetings(merged.meetings);
    setTimetableSourceByMeetingId(previous => ({
      ...previous, ...Object.fromEntries(added.map(row => [row.id, id]))
    }));
    setTimetableNotice(extraction.warnings.join(' '));
  }

  function replaceTimetableFile(fileId: string, newFile: File) {
    setTimetableNotice('');
    const normalized = /\.(png|jpe?g|webp|pdf|ics)$/i.test(newFile.name)
      ? newFile
      : new File([newFile], `${newFile.name || 'Timetable screenshot'}.${newFile.type.split('/')[1] || 'png'}`, {
          type: newFile.type,
          lastModified: newFile.lastModified
        });
    // Clear old meetings from this file before re-extracting.
    setTimetableMeetings(prev => prev.filter(m => timetableSourceByMeetingId[m.id] !== fileId));
    setConflictResolutions({});
    void extractSingleTimetableFile(fileId, normalized);
  }

  function removeTimetableFile(fileId: string) {
    setTimetableFiles(prev => prev.filter(f => f.id !== fileId));
    setTimetableMeetings(prev => prev.filter(m => timetableSourceByMeetingId[m.id] !== fileId));
    setTimetableSourceByMeetingId(prev => {
      const next = { ...prev };
      for (const [mId, fId] of Object.entries(next)) {
        if (fId === fileId) delete next[mId];
      }
      return next;
    });
    setConflictResolutions({});
  }

  function addManualClassToDraft(defaultCode = ''): string {
    const id = `manual:${crypto.randomUUID()}`;
    const meeting: TimetableMeeting = {
      id,
      code: defaultCode,
      kind: 'lecture',
      include: true,
      issues: []
    };
    setTimetableMeetings(prev => [...prev, meeting]);
    return id;
  }

  function submitManualClassForm(event: React.FormEvent) {
    event.preventDefault();
    if (!manualDraft.code.trim() || !manualDraft.start || !manualDraft.end || manualDraft.start >= manualDraft.end) {
      setTimetableNotice('Enter a course code and valid start/end time.');
      return;
    }
    const id = `manual:${crypto.randomUUID()}`;
    const meeting: TimetableMeeting = {
      id,
      code: manualDraft.code.trim(),
      name: manualDraft.name.trim() || undefined,
      kind: manualDraft.kind,
      section: manualDraft.section.trim() || undefined,
      day: manualDraft.day,
      start: manualDraft.start,
      end: manualDraft.end,
      location: manualDraft.location.trim() || undefined,
      recurrence: { start: s.semester.start, end: s.semester.end, interval: 1 },
      include: true,
      issues: []
    };
    setTimetableMeetings(prev => [...prev, meeting]);
    setTimetableNotice(`Added ${meeting.code} (${days[manualDraft.day - 1].slice(0, 3)} ${timeRange(manualDraft.start, manualDraft.end)}).`);
    setManualDraft(prev => ({ ...prev, section: '', location: '' }));
  }

  // ---- Stage 3: Syllabus extraction & management ----
  async function extractSingleSyllabusFile(itemId: string, file: File, manual = false) {
    setSyllabusFiles(prev =>
      prev.map(item => (item.id === itemId ? { ...item, file, status: 'reading', error: undefined } : item))
    );
    try {
      if (!ALLOWED_SYLLABUS_EXT.test(file.name)) {
        throw new Error('Unsupported file type. Choose a PDF, DOCX, or TXT syllabus.');
      }
      if (file.size === 0 || file.size > MAX_SYLLABUS_BYTES) {
        throw new Error('File must be non-empty and under 10 MB.');
      }
      const base64 = await readCourseSource(file);
      const preview = await callService('importSyllabus', {
        filename: file.name,
        pdfBase64: base64,
        useSemesterYear,
        manual
      });
      const draft = structuredClone(preview.draft!);
      setSyllabusFiles(prev => {
        const duplicate = findDuplicateSyllabus(
          prev.map(p => ({ id: p.id, filename: p.file.name, status: p.status, preview: p.preview, draft: p.draft })),
          preview.importKey,
          itemId
        );
        if (duplicate) {
          setSyllabusNotice(`${file.name} matches ${duplicate.filename} and was skipped as a duplicate.`);
          return prev.filter(item => item.id !== itemId);
        }
        return prev.map(item =>
          item.id === itemId
            ? {
                ...item,
                file,
                status: 'ready',
                preview,
                draft,
                progress: undefined,
                userEdited: false,
            importerVersion: preview.importerVersion ?? currentImporterVersion(),
                error: undefined
              }
            : item
        );
      });
    } catch (failure) {
      setSyllabusFiles(prev =>
        prev.map(item =>
          item.id === itemId
            ? { ...item, status: 'error', error: cleanError(failure, 'Could not read this syllabus.') }
            : item
        )
      );
    }
  }

  function addSyllabusFiles(incoming: FileList | File[]) {
    if (!draftLoaded) return;
    setSyllabusNotice('');
    const list = Array.from(incoming);
    if (!list.length) return;
    const entries: SavedUnifiedSyllabusItem[] = [];
    const reReadTargets: Array<{ id: string; file: File }> = [];
    for (const file of list) {
      const existing = syllabusFiles.find(
        item =>
          item.file.name === file.name &&
          item.file.size === file.size &&
          item.file.lastModified === file.lastModified &&
          item.status !== 'error'
      );
      if (existing) {
        reReadTargets.push({ id: existing.id, file });
        continue;
      }
      entries.push({ id: crypto.randomUUID(), file, status: 'reading' });
    }
    if (reReadTargets.length > 0) {
      setSyllabusNotice(
        `Re-reading ${reReadTargets.map(t => t.file.name).join(', ')} with the latest importer.`
      );
      for (const target of reReadTargets) {
        setConflictResolutions(prev =>
          Object.fromEntries(Object.entries(prev).filter(([k]) => !k.includes(`:${target.id}:`)))
        );
        void extractSingleSyllabusFile(target.id, target.file, false);
      }
    }
    if (!entries.length) return;
    setSyllabusFiles(prev => [...prev, ...entries]);
    for (const entry of entries) {
      void extractSingleSyllabusFile(entry.id, entry.file, false);
    }
  }

  function replaceSyllabusFile(itemId: string, newFile: File) {
    setSyllabusNotice('');
    setConflictResolutions(prev =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !k.includes(`:${itemId}:`)))
    );
    void extractSingleSyllabusFile(itemId, newFile, false);
  }

  function removeSyllabusFile(itemId: string) {
    setSyllabusFiles(prev => prev.filter(f => f.id !== itemId));
    setConflictResolutions(prev =>
      Object.fromEntries(Object.entries(prev).filter(([k]) => !k.includes(`:${itemId}:`)))
    );
  }

  function resumeLegacySetup() {
    if (!legacySetup) return;
    const id = crypto.randomUUID();
    const item: SavedUnifiedSyllabusItem = {
      id,
      file: legacySetup.source.file,
      status: 'ready',
      preview: legacySetup.preview,
      draft: structuredClone(legacySetup.progress?.draft ?? legacySetup.preview.draft!),
      acceptedBounds: legacySetup.progress?.acceptedBounds,
      progress: legacySetup.progress
    };
    setSyllabusFiles(prev => [...prev, item]);
    setStage('review');
    setLegacySetup(undefined);
    void discardCourseSetup(semesterId).catch(() => {});
  }

  // ---- Stage 6: Atomic Finish Commit ----
  async function handleFinish(skipPreferences: boolean) {
    setCommitError('');
    if (!reconciled.canCommit) {
      setStage('review');
      setCommitError('Resolve the highlighted academic review items before finishing.');
      return;
    }

    setCommitting(true);
    try {
      const { syllabi: preparedSyllabi, timetableMeetings: finalMeetings, extendSemester } =
        prepareUnifiedCommitData(draftSnapshot, reconciled, s.courses);

      const syllabusPayloads = await Promise.all(
        preparedSyllabi.map(async entry => {
          const sourceItem = syllabusFiles.find(f => f.id === entry.syllabusSourceId);
          if (!sourceItem) throw new Error(`Missing source file for ${entry.filename}.`);
          return {
            importKey: entry.importKey,
            filename: entry.filename,
            pdfBase64: await readCourseSource(sourceItem.file),
            courseId: entry.courseId,
            draft: entry.draft
          };
        })
      );

      let preferencesPayload:
        | {
            profile: Pick<
              StudentContext['profile'],
              | 'name'
              | 'preferredSessionMinutes'
              | 'studyPreference'
              | 'classGapStudy'
              | 'studyWorkload'
              | 'studyPlanning'
              | 'workSchedule'
            >;
            availability: Availability[];
          }
        | undefined;

      if (!skipPreferences) {
        const preset = quickHoursPresets.find(p => p.id === prefs.hoursPreset);
        const nextAvailability = prefs.studyHours ?? (preset && preset.id !== 'later' ? preset.windows() : s.availability);
        const baseWorkload = s.profile.studyWorkload ?? defaultStudyWorkload;
        preferencesPayload = {
          profile: {
            name: s.profile.name,
            preferredSessionMinutes: s.profile.preferredSessionMinutes,
            studyPreference: prefs.studyPreference,
            classGapStudy: s.profile.classGapStudy,
            studyWorkload: { ...baseWorkload, weeklyMinutes: prefs.weeklyMinutes },
            studyPlanning: nextAvailability.length ? {
              ...defaultStudyPlanning, ...s.profile.studyPlanning, availabilityConfirmed: true
            } : s.profile.studyPlanning,
            workSchedule: s.profile.workSchedule
          },
          availability: nextAvailability
        };
      }

      const hasAnythingToCommit =
        syllabusPayloads.length > 0 || finalMeetings.length > 0 || !!preferencesPayload;

      let committedCourseIds: string[] = [];
      if (hasAnythingToCommit) {
        const result = await save(async () => {
          const latest = await services.getStudentContext({});
          return services.commitSemesterOnboarding({
            semesterId: latest.semester.id,
            sourceRevision: latest.revision,
            extendSemester,
            syllabi: syllabusPayloads,
            timetable: finalMeetings.length
              ? { useSemesterDates: useSemesterDatesForTimetable, meetings: finalMeetings }
              : undefined,
            preferences: preferencesPayload
          });
        }, () => `${s.semester.label} is ready.`);
        committedCourseIds = result.courseIds;
      }

      await discardUnifiedDraft(semesterId).catch(() => {});
      dirty(false, 'unified-onboarding');
      onComplete(committedCourseIds);
    } catch (failure) {
      setCommitError(cleanError(failure, 'Could not finish semester setup. Review your items and try again.'));
    } finally {
      setCommitting(false);
    }
  }

  // Deep source-linked SyllabusReview view in draft mode.
  const inspecting = inspectingSyllabusId
    ? syllabusFiles.find(item => item.id === inspectingSyllabusId)
    : undefined;
  if (inspecting && inspecting.preview) {
    const initialProgress: SetupProgress = inspecting.progress ?? {
      draft: inspecting.draft ?? inspecting.preview.draft!,
      section: 'Resolve',
      advanced: false,
      checked: [],
      courseId: '',
      revision: inspecting.preview.sourceRevision ?? s.revision,
      acceptedBounds: inspecting.acceptedBounds
    };
    const otherCodes = syllabusFiles.flatMap(other =>
      other.id !== inspecting.id && other.status !== 'error' && other.draft?.courseCode
        ? [other.draft.courseCode]
        : []
    );
    return (
      <section className="onboarding-page is-wide">
        <div className="section-heading">
          <button
            type="button"
            className="secondary"
            onClick={() => setInspectingSyllabusId(null)}
          >
            ← Back to academic review
          </button>
          <span className="quiet">{inspecting.file.name}</span>
        </div>
        <div className="card setup-assistant workspace-section">
          <SyllabusReview
            s={s}
            preview={inspecting.preview}
            source={{ file: inspecting.file }}
            savedProgress={initialProgress}
            batchCodes={otherCodes}
            draftOnly
            onDoneDraft={() => setInspectingSyllabusId(null)}
            onProgress={progress => {
              setSyllabusFiles(prev =>
                prev.map(row =>
                  row.id === inspecting.id
                    ? {
                        ...row,
                        draft: progress.draft,
                        acceptedBounds: progress.acceptedBounds,
                        progress,
                        userEdited: true
                      }
                    : row
                )
              );
            }}
            save={save}
            refresh={refresh}
            dirty={() => {}}
            onSaved={() => setInspectingSyllabusId(null)}
          />
        </div>
      </section>
    );
  }

  const currentStepIndex = UNIFIED_STEPS.findIndex(item => item.id === stage);
  const readingTimetableCount = timetableFiles.filter(f => f.status === 'reading').length;
  const readingSyllabiCount = syllabusFiles.filter(f => f.status === 'reading').length;
  const activeTimetableCount = timetableMeetings.filter(m => m.include).length;
  const unconfirmedSyllabusClasses = syllabusFiles.some(
    f =>
      f.status === 'ready' &&
      f.draft?.activities?.some(
        (a, idx) =>
          a.include !== false &&
          isClassKind(a.kind) &&
          !a.optional &&
          hasDraftClassTimes(a) &&
          !a.confirmed &&
          !reconciled.reconciledSyllabusActivityKeys.has(`${f.id}:${idx}`)
      )
  );

  function toggleAllSyllabusClassesConfirmed(confirmed: boolean) {
    setSyllabusFiles(prev =>
      prev.map(f => {
        if (f.status !== 'ready' || !f.draft) return f;
        return {
          ...f,
          draft: {
            ...f.draft,
            activities: f.draft.activities?.map((a, idx) =>
              a.include !== false &&
              isClassKind(a.kind) &&
              !a.optional &&
              hasDraftClassTimes(a) &&
              !reconciled.reconciledSyllabusActivityKeys.has(`${f.id}:${idx}`)
                ? { ...a, confirmed }
                : a
            )
          }
        };
      })
    );
  }

  return (
    <section
      className={'onboarding-page' + (stage === 'review' ? ' is-wide' : '')}
      aria-labelledby="onboarding-title"
    >
      <div className="onboarding-hero">
        <div className="section-heading">
          <h1 id="onboarding-title" tabIndex={-1}>
            Set up {s.semester.label}
          </h1>
          <button type="button" className="text-button" onClick={onSkip}>
            Skip to empty calendar
          </button>
        </div>
        <p>
          Add syllabi and class times, then review your semester calendar.
        </p>
      </div>

      <nav aria-label="Semester setup steps">
        <ol className="onboarding-steps">
          {UNIFIED_STEPS.map((item, idx) => {
            const isCurrent = item.id === stage;
            const isDone = idx < currentStepIndex && (
              item.id === 'semester' ? semesterConfirmed :
                item.id === 'timetable' ? activeTimetableCount > 0 :
                  item.id === 'syllabi' ? syllabusFiles.some(file => file.status === 'ready') : reconciled.canCommit
            );
            const canJump =
              idx <= currentStepIndex ||
              (item.id === 'preferences' ? reconciled.canCommit : true);
            return (
              <li
                key={item.id}
                aria-current={isCurrent ? 'step' : undefined}
                data-done={isDone}
              >
                <span className="onboarding-step-num" aria-hidden="true">
                  {isDone ? '✓' : idx + 1}
                </span>
                {canJump && !isCurrent ? (
                  <button
                    type="button"
                    className="onboarding-step-btn"
                    onClick={() => setStage(item.id as OnboardingStage)}
                  >
                    {item.label}
                  </button>
                ) : (
                  <span>{item.label}</span>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {storageWarning && (
        <p className="syllabus-issue" role="status">
          Draft storage is unavailable in this browser. Keep this tab open until you finish setup.
        </p>
      )}

      {legacySetup && (
        <div className="schedule-notice">
          <div>
            <strong>Unfinished syllabus review found</strong>
            <p>{legacySetup.source.file.name} is saved on this device.</p>
          </div>
          <div className="form-actions">
            <button type="button" onClick={resumeLegacySetup}>
              Include in setup
            </button>
            <button
              type="button"
              className="text-button"
              onClick={() => {
                void discardCourseSetup(semesterId).catch(() => {});
                setLegacySetup(undefined);
              }}
            >
              Discard
            </button>
          </div>
        </div>
      )}

      {/* STAGE 1: Semester setup */}
      {stage === 'semester' && (
        <div className="workspace-section">
          <h2>Confirm your semester dates</h2>
          <p className="settings-lead">
            Motion uses these dates to place weekly classes and check assessment deadlines.
          </p>
          <form className="edit-form" onSubmit={e => void handleSemesterContinue(e)}>
            <RegistrarDatePicker apply={term => {
              setTermLabel(term.label);
              setTermStart(term.start);
              setTermEnd(term.end);
            }}/>
            <label>
              Semester name
              <input
                name="label"
                maxLength={80}
                required
                value={termLabel}
                onChange={e => setTermLabel(e.target.value)}
              />
            </label>
            <div className="form-grid">
              <label>
                First day of classes
                <WorkspaceDateField
                  name="start"
                  type="date"
                  required
                  value={termStart}
                  onChange={e => setTermStart(e.target.value)}
                />
              </label>
              <label>
                Last day of semester
                <WorkspaceDateField
                  name="end"
                  type="date"
                  required
                  min={termStart}
                  value={termEnd}
                  onChange={e => setTermEnd(e.target.value)}
                />
              </label>
            </div>
            <div className="onboarding-footer">
              <div className="form-actions">
                <button disabled={savingTerm || !termLabel.trim() || !termStart || !termEnd || termStart > termEnd}>
                  {savingTerm ? 'Saving dates…' : 'Continue to timetable'}
                </button>
              </div>
              <small>You can adjust semester dates later in Settings.</small>
            </div>
          </form>
        </div>
      )}

      {/* STAGE 2: Timetable */}
      {stage === 'timetable' && (
        <div className="settings-stack">
          <div className="workspace-section">
            <h2>Add your weekly timetable</h2>
            <p className="settings-lead">
              Paste a screenshot (<kbd>Ctrl+V</kbd> or <kbd>⌘V</kbd>) or drop a file — works with Mosaic, ACORN, Quest, SOLUS, PDF, or .ics.
            </p>

            <div
              className={'timetable-drop' + (draggingTimetable ? ' dragging' : '')}
              onDragOver={e => {
                if (e.dataTransfer.types.includes('Files')) {
                  e.preventDefault();
                  setDraggingTimetable(true);
                }
              }}
              onDragLeave={() => setDraggingTimetable(false)}
              onDrop={e => {
                e.preventDefault();
                setDraggingTimetable(false);
                if (e.dataTransfer.files?.length) addTimetableFiles(e.dataTransfer.files);
              }}
            >
              <input
                id={timetableInputId}
                ref={timetableInputRef}
                type="file"
                accept={ALLOWED_TIMETABLE_ACCEPT}
                multiple
                hidden
                disabled={!draftLoaded}
                aria-label="Choose timetable files"
                onChange={e => {
                  if (e.target.files?.length) addTimetableFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={timetablePhotoRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                hidden
                disabled={!draftLoaded}
                aria-label="Choose timetable photos"
                onChange={e => {
                  if (e.target.files?.length) addTimetableFiles(e.target.files);
                  e.target.value = '';
                }}
              />
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={!draftLoaded}
                  onClick={() => timetableInputRef.current?.click()}
                >
                  Choose timetable files
                </button>
                <button
                  type="button"
                  className="secondary timetable-photo-button"
                  disabled={!draftLoaded}
                  onClick={() => timetablePhotoRef.current?.click()}
                >
                  Choose photos
                </button>
              </div>
              <small>
                Paste a screenshot anytime, drop files here, or upload PNG, JPEG, WebP, PDF, or ICS
                (up to 8 MB each).
              </small>
            </div>

            <TimetableFeed disabled={!draftLoaded || timetableFiles.length >= 12 || readingTimetableCount > 0} onRead={addTimetableFeed}/>

            <details className="workspace-disclosure" onToggle={event => setShowConnections(event.currentTarget.open)}>
              <summary>Connect a learning platform</summary>
              {showConnections && <div className="disclosure-body">
                <LmsIntegration editor={editor} busy={!draftLoaded || readingTimetableCount > 0}/>
              </div>}
            </details>

            {timetableNotice && (
              <p className="quiet" role="status">
                {timetableNotice}
              </p>
            )}

            {timetableFiles.length > 0 && (
              <ul className="timetable-files">
                {timetableFiles.map(item => (
                  <li key={item.id}>
                    {isImageFile(item.file) && <TimetableImage file={item.file} />}
                    <strong>{item.file.name}</strong>
                    {item.status === 'reading' && (
                      <span className="status-badge tone-accent">
                        <span className="spinner" aria-hidden="true" /> Reading
                      </span>
                    )}
                    {item.status === 'ready' && (
                      <span className="status-badge tone-ok">
                        {item.extraction?.meetings.length || 0}{' '}
                        {(item.extraction?.meetings.length || 0) === 1 ? 'class' : 'classes'} found
                      </span>
                    )}
                    {item.status === 'error' && (
                      <>
                        <span className="status-badge tone-error">Could not read</span>
                        <small role="alert">{item.error}</small>
                      </>
                    )}
                    <div className="form-actions">
                      {item.status === 'error' && (
                        <button
                          type="button"
                          className="text-button"
                          onClick={() => void extractSingleTimetableFile(item.id, item.file)}
                        >
                          Retry
                        </button>
                      )}
                      <label className="text-button file-replace-inline">
                        Replace
                        <input
                          type="file"
                          className="sr-only"
                          accept={ALLOWED_TIMETABLE_ACCEPT}
                          aria-label={`Replace ${item.file.name}`}
                          onChange={e => {
                            const next = e.target.files?.[0];
                            if (next) replaceTimetableFile(item.id, next);
                            e.target.value = '';
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className="text-button danger"
                        aria-label={`Remove ${item.file.name}`}
                        onClick={() => removeTimetableFile(item.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Progressive disclosure for manual class entry */}
            <details
              className="workspace-disclosure"
              open={showManualClassForm}
              onToggle={e => setShowManualClassForm(e.currentTarget.open)}
            >
              <summary>
                Enter classes manually
                {timetableMeetings.some(m => m.id.startsWith('manual:') && m.include)
                  ? ` (${timetableMeetings.filter(m => m.id.startsWith('manual:') && m.include).length} added)`
                  : ''}
              </summary>
              <form className="disclosure-body edit-form" onSubmit={submitManualClassForm}>
                <div className="form-grid">
                  <label>
                    Course code
                    <input
                      maxLength={30}
                      required
                      placeholder="e.g. MATH 2FM3"
                      value={manualDraft.code}
                      onChange={e => setManualDraft(prev => ({ ...prev, code: e.target.value }))}
                    />
                  </label>
                  <label>
                    Course name (optional)
                    <input
                      maxLength={100}
                      placeholder="e.g. Financial Mathematics"
                      value={manualDraft.name}
                      onChange={e => setManualDraft(prev => ({ ...prev, name: e.target.value }))}
                    />
                  </label>
                  <label>
                    Type
                    <select
                      value={manualDraft.kind}
                      onChange={e =>
                        setManualDraft(prev => ({
                          ...prev,
                          kind: e.target.value as TimetableMeeting['kind']
                        }))
                      }
                    >
                      {classKinds.map(kind => (
                        <option key={kind} value={kind}>
                          {activityLabels[kind]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Day
                    <select
                      value={manualDraft.day}
                      onChange={e => setManualDraft(prev => ({ ...prev, day: Number(e.target.value) }))}
                    >
                      {days.map((day, idx) => (
                        <option key={day} value={idx + 1}>
                          {day}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Start time
                    <WorkspaceDateField
                      type="time"
                      required
                      value={manualDraft.start}
                      onChange={e => setManualDraft(prev => ({ ...prev, start: e.target.value }))}
                    />
                  </label>
                  <label>
                    End time
                    <WorkspaceDateField
                      type="time"
                      required
                      value={manualDraft.end}
                      onChange={e => setManualDraft(prev => ({ ...prev, end: e.target.value }))}
                    />
                  </label>
                  <label>
                    Section (optional)
                    <input
                      maxLength={80}
                      placeholder="e.g. C01"
                      value={manualDraft.section}
                      onChange={e => setManualDraft(prev => ({ ...prev, section: e.target.value }))}
                    />
                  </label>
                  <label>
                    Location (optional)
                    <input
                      maxLength={300}
                      placeholder="e.g. BSB 147"
                      value={manualDraft.location}
                      onChange={e => setManualDraft(prev => ({ ...prev, location: e.target.value }))}
                    />
                  </label>
                </div>
                <div className="form-actions">
                  <button type="submit" className="secondary">
                    Add class
                  </button>
                </div>
              </form>
            </details>

            {activeTimetableCount > 0 && (
              <p className="quiet" role="status">
                {activeTimetableCount} {activeTimetableCount === 1 ? 'class' : 'classes'} ready in
                your semester draft. Next, upload your syllabi to add deadlines and grading.
              </p>
            )}
          </div>

          <div className="onboarding-footer">
            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setStage('semester')}>
                ← Back
              </button>
              <button
                type="button"
                disabled={readingTimetableCount > 0}
                onClick={() => setStage('syllabi')}
              >
                {readingTimetableCount > 0
                  ? 'Reading timetable…'
                  : activeTimetableCount > 0
                    ? 'Continue to syllabi'
                    : 'Skip timetable & continue'}
              </button>
            </div>
            <small>All processing stays local on your device.</small>
          </div>
        </div>
      )}

      {/* STAGE 3: Syllabi */}
      {stage === 'syllabi' && (
        <div className="settings-stack">
          <div className="workspace-section">
            <h2>Upload your course syllabi</h2>
            <p className="settings-lead">
              {activeTimetableCount > 0
                ? 'Drop all of your course outlines at once. Syllabi automatically match and enrich the courses from your timetable.'
                : 'Drop all of your course outlines at once to extract deadlines, grading weights, class times, and contacts.'}
            </p>

            <label
              htmlFor={syllabusInputId}
              className={'bulk-dropzone' + (draggingSyllabus ? ' dragging' : '')}
              onDragOver={e => {
                e.preventDefault();
                setDraggingSyllabus(true);
              }}
              onDragLeave={() => setDraggingSyllabus(false)}
              onDrop={e => {
                e.preventDefault();
                setDraggingSyllabus(false);
                if (e.dataTransfer.files?.length) addSyllabusFiles(e.dataTransfer.files);
              }}
            >
              <strong>Drop your course syllabi here</strong>
              <span>Select one or multiple PDF, DOCX, or TXT files (up to 10 MB each).</span>
              <span className="dropzone-cta" aria-hidden="true">
                Choose syllabus files
              </span>
              <input
                id={syllabusInputId}
                ref={syllabusInputRef}
                className="sr-only"
                type="file"
                multiple
                disabled={!draftLoaded}
                accept=".pdf,.docx,.txt"
                onChange={e => {
                  if (e.target.files?.length) addSyllabusFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>

            {syllabusNotice && (
              <p className="quiet" role="status">
                {syllabusNotice}
              </p>
            )}

            {syllabusFiles.length > 0 && (
              <div className="import-queue">
                {syllabusFiles.map(item => {
                  const matchesTimetable =
                    !!item.draft &&
                    timetableMeetings.some(
                      m =>
                        m.include &&
                        resolveCourseIdentity(
                          { code: m.code, name: m.name },
                          {
                            code: item.draft!.courseCode,
                            name: item.draft!.courseName,
                            crossListedCodes: item.draft!.details?.crossListedCodes
                          }
                        ).matched
                    );
                  const isStaleEdited =
                    item.status === 'ready' &&
                        (item.importerVersion ?? item.preview?.importerVersion) !== currentImporterVersion();
                  return (
                    <article
                      key={item.id}
                      className={
                        'import-course-card ' +
                        (item.status === 'error' ? 'state-error' : '')
                      }
                    >
                      <div className="import-course-head">
                        <div className="import-course-title">
                          <h3>
                            {item.draft?.courseCode || item.draft?.courseName
                              ? [item.draft.courseCode, item.draft.courseName].filter(Boolean).join(' · ')
                              : item.file.name}
                          </h3>
                          <small>{item.file.name}</small>
                        </div>
                        <div className="form-actions">
                          {matchesTimetable && (
                            <span className="status-badge tone-accent">Matches timetable</span>
                          )}
                          {item.status === 'reading' && (
                            <span className="status-badge tone-accent">
                              <span className="spinner" aria-hidden="true" /> Reading
                            </span>
                          )}
                          {item.status === 'ready' && (
                            <span className="status-badge tone-ok">Extracted</span>
                          )}
                          {item.status === 'error' && (
                            <span className="status-badge tone-error">Could not read</span>
                          )}
                        </div>
                      </div>
                      {item.status === 'error' && <p role="alert">{item.error}</p>}
                      {isStaleEdited && (
                        <p className="quiet" role="status">
                          Extracted with an older importer version. Your edits were kept — click Re-read to re-parse with the updated importer.
                        </p>
                      )}
                      <div className="form-actions">
                        {item.status === 'ready' && (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => {
                              setConflictResolutions(prev =>
                                Object.fromEntries(Object.entries(prev).filter(([k]) => !k.includes(`:${item.id}:`)))
                              );
                              void extractSingleSyllabusFile(item.id, item.file, false);
                            }}
                          >
                            Re-read
                          </button>
                        )}
                        {item.status === 'error' && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => void extractSingleSyllabusFile(item.id, item.file, false)}
                          >
                            Retry
                          </button>
                        )}
                        {item.status === 'error' && /\.pdf$/i.test(item.file.name) && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => void extractSingleSyllabusFile(item.id, item.file, true)}
                          >
                            Enter details manually from PDF
                          </button>
                        )}
                        <label className="text-button file-replace-inline">
                          Replace
                          <input
                            type="file"
                            className="sr-only"
                            accept=".pdf,.docx,.txt"
                            aria-label={`Replace ${item.file.name}`}
                            onChange={e => {
                              const next = e.target.files?.[0];
                              if (next) replaceSyllabusFile(item.id, next);
                              e.target.value = '';
                            }}
                          />
                        </label>
                        <button
                          type="button"
                          className="text-button danger"
                          onClick={() => removeSyllabusFile(item.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            <details className="workspace-disclosure">
              <summary>Date options</summary>
              <div className="disclosure-body">
                <label>
                  <input
                    type="checkbox"
                    checked={useSemesterYear}
                    onChange={e => setUseSemesterYear(e.target.checked)}
                  />
                  Use {s.semester.start.slice(0, 4)} for syllabus dates that omit the year
                </label>
              </div>
            </details>
          </div>

          <div className="onboarding-footer">
            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setStage('timetable')}>
                {activeTimetableCount ? 'Review timetable' : 'Add timetable'}
              </button>
              <button
                type="button"
                disabled={readingSyllabiCount > 0}
                onClick={() =>
                  setStage(
                    syllabusFiles.length > 0 || activeTimetableCount > 0 || timetableFiles.length > 0
                      ? 'review'
                      : 'preferences'
                  )
                }
              >
                {readingSyllabiCount > 0
                  ? `Reading ${readingSyllabiCount} ${readingSyllabiCount === 1 ? 'syllabus' : 'syllabi'}…`
                  : syllabusFiles.length > 0 || activeTimetableCount > 0
                    ? 'Continue to review'
                    : 'Skip syllabi & continue'}
              </button>
            </div>
            <small>You can always upload more syllabi later from Courses.</small>
          </div>
        </div>
      )}

      {/* STAGE 4: Unified Academic Review */}
      {stage === 'review' && (
        <div className="settings-stack">
          {unconfirmedSyllabusClasses && (
            <div className="schedule-notice">
              <div>
                <strong>Syllabus class times found</strong>
                <p>
                  One or more syllabi include recurring class times not yet confirmed for your
                  calendar.
                </p>
              </div>
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => toggleAllSyllabusClassesConfirmed(true)}
                >
                  Include syllabus class times on calendar
                </button>
              </div>
            </div>
          )}

          <UnifiedAcademicReview
            s={s}
            reconciled={reconciled}
            timetableFiles={timetableFiles}
            timetableMeetings={timetableMeetings}
            timetableSourceByMeetingId={timetableSourceByMeetingId}
            useSemesterDatesForTimetable={useSemesterDatesForTimetable}
            syllabusFiles={syllabusFiles}
            onSetUseSemesterDates={setUseSemesterDatesForTimetable}
            onResolveConflict={(conflictId, choice) =>
              setConflictResolutions(prev => ({ ...prev, [conflictId]: choice }))
            }
            onEditMeeting={(meetingId, patch) =>
              setTimetableMeetings(prev =>
                prev.map(m => (m.id === meetingId ? { ...m, ...patch } : m))
              )
            }
            onAddManualMeeting={defaultCode => addManualClassToDraft(defaultCode)}
            onUpdateSyllabus={(id, updater) =>
              setSyllabusFiles(prev =>
                prev.map(item => (item.id === id ? { ...updater(item), userEdited: true } : item))
              )
            }
            onAcceptBounds={(syllabusId, bounds) =>
              setSyllabusFiles(prev =>
                prev.map(item => (item.id === syllabusId ? { ...item, acceptedBounds: bounds } : item))
              )
            }
            onInspectSyllabus={id => setInspectingSyllabusId(id)}
            onRetryTimetableFile={id => {
              const target = timetableFiles.find(f => f.id === id);
              if (target) void extractSingleTimetableFile(id, target.file);
            }}
            onReplaceTimetableFile={replaceTimetableFile}
            onRemoveTimetableFile={removeTimetableFile}
            onRetrySyllabusFile={id => {
              const target = syllabusFiles.find(f => f.id === id);
              if (target) void extractSingleSyllabusFile(id, target.file, false);
            }}
            onReplaceSyllabusFile={replaceSyllabusFile}
            onManualSyllabusPdf={id => {
              const target = syllabusFiles.find(f => f.id === id);
              if (target) void extractSingleSyllabusFile(id, target.file, true);
            }}
            onRemoveSyllabusFile={removeSyllabusFile}
            onBack={() => setStage('syllabi')}
            onContinue={() => setStage('preferences')}
          />
        </div>
      )}

      {/* STAGE 5: Preferences & Finish */}
      {stage === 'preferences' && (
        <div className="settings-stack">
          <div className="workspace-section">
            <h2>Ready to open {s.semester.label}</h2>
            <p className="settings-lead">
              Your classes and deadlines are ready.
            </p>

            <div className="onboarding-summary-strip" role="status">
              <strong>Ready for {s.semester.label}:</strong>{' '}
              {reconciled.courses.length}{' '}
              {reconciled.courses.length === 1 ? 'course' : 'courses'} ·{' '}
              {reconciled.effectiveClasses.length}{' '}
              {reconciled.effectiveClasses.length === 1 ? 'weekly class' : 'weekly classes'} ·{' '}
              {reconciled.courses.reduce((sum, c) => sum + c.datedAssessmentsCount, 0)}{' '}
              {reconciled.courses.reduce((sum, c) => sum + c.datedAssessmentsCount, 0) === 1
                ? 'deadline'
                : 'deadlines'}
            </div>

            <form
              className="edit-form"
              onSubmit={e => {
                e.preventDefault();
                void handleFinish(false);
              }}
            >
              {commitError && (
                <p className="syllabus-issue" role="alert">
                  {commitError}
                </p>
              )}

              <section className="setup-study-hours">
                <h3>When does studying fit your week?</h3>
                <p className="settings-lead">Set hours now so Motion can suggest study time around your classes. You can move or ignore any suggestion.</p>
                <StudyHoursFields windows={prefs.studyHours ?? s.availability}
                  onChange={studyHours => setPrefs(prev => ({ ...prev, hoursPreset: 'later', studyHours }))}/>
              </section>
              <div className="form-actions">
                <button type="submit" disabled={committing}>
                  {committing ? 'Setting up semester…' : 'Finish & open calendar'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={committing}
                  onClick={() => void handleFinish(true)}
                >
                  Skip for now
                </button>
              </div>

              <details className="workspace-disclosure">
                <summary>More study preferences</summary>
                <div className="disclosure-body settings-stack">
                  <div className="form-grid">
                    <label>
                      Weekly study pace
                      <select
                        value={prefs.weeklyMinutes}
                        onChange={e =>
                          setPrefs(prev => ({ ...prev, weeklyMinutes: Number(e.target.value) }))
                        }
                      >
                        {pacePresets.map(p => (
                          <option key={p.minutes} value={p.minutes}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Best time of day for focus
                      <select
                        value={prefs.studyPreference}
                        onChange={e =>
                          setPrefs(prev => ({
                            ...prev,
                            studyPreference: e.target.value as UnifiedOnboardingPreferences['studyPreference']
                          }))
                        }
                      >
                        <option value="morning">Morning</option>
                        <option value="afternoon">Afternoon</option>
                        <option value="evening">Evening</option>
                      </select>
                    </label>
                  </div>
                </div>
              </details>

              <div className="onboarding-footer">
                <div className="form-actions">
                  <button
                    type="button"
                    className="secondary"
                    disabled={committing}
                    onClick={() => setStage('review')}
                  >
                    ← Back to review
                  </button>
                </div>
                <small>
                  You can adjust weekly hours, protected days, and study planning anytime in
                  Settings.
                </small>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}

// ---- Standalone bulk syllabus import for existing semesters (Courses -> Import syllabi) ----

type QueueStatus = 'reading' | 'ready' | 'attention' | 'error' | 'saving' | 'saved';

interface QueueItem {
  id: string;
  file: File;
  status: QueueStatus;
  error?: string;
  preview?: SyllabusResult;
  draft?: SyllabusDraft;
  acceptedBounds?: { start: string; end: string };
  savedCourseId?: string;
  reused?: boolean;
  progress?: SetupProgress;
}

const formatClassSummary = (row: DraftActivity) =>
  hasDraftClassTimes(row) && row.schedule
    ? `${row.title}: ${row.schedule.weekdays.map(d => classWeekdays[d - 1]).join('/')} ${timeRange(row.schedule.startTime, row.schedule.endTime)}`
    : `${row.title}: times not listed`;

function sanitizeDraftActivities(draft: SyllabusDraft): SyllabusDraft {
  return {
    ...draft,
    activities: draft.activities?.map(row =>
      isClassKind(row.kind) && !hasDraftClassTimes(row)
        ? { ...row, schedule: undefined, confirmed: false }
        : row
    )
  };
}

function otherBatchCodes(item: QueueItem, queue: QueueItem[]) {
  return queue.flatMap(other =>
    other.id !== item.id && other.status !== 'saved' && other.draft?.courseCode
      ? [other.draft.courseCode]
      : []
  );
}

function itemBlockers(item: QueueItem, s: StudentContext, allItems: QueueItem[]): string[] {
  if (!item.draft) return [];
  if (item.preview?.importKey && s.syllabusImports?.some(receipt => receipt.key === item.preview?.importKey)) {
    return [];
  }
  const clean = sanitizeDraftActivities(item.draft);
  const offeredBounds = reviewedSemesterBounds(clean, s.semester);
  const extension =
    offeredBounds &&
    offeredBounds.start === item.acceptedBounds?.start &&
    offeredBounds.end === item.acceptedBounds?.end
      ? item.acceptedBounds
      : undefined;
  const semester = { ...s.semester, ...extension };
  const blockers = resolutionTasks(clean, semester, [
    ...s.courses.map(course => course.code),
    ...otherBatchCodes(item, allItems)
  ])
    .filter(task => task.required)
    .map(task => task.question);
  if (item.progress?.courseId) blockers.push('Confirm the update from the course review.');
  if (offeredBounds && !extension) {
    blockers.push(
      `Confirmed classes run ${offeredBounds.start} to ${offeredBounds.end} (outside ${s.semester.start}–${s.semester.end}).`
    );
  }
  for (const issue of reviewIssues(clean, { semester })) {
    if (issue.blocking) blockers.push(issue.message);
  }
  return blockers;
}

function StandaloneSyllabusImport({
  editor,
  onComplete,
  onAddManual,
  onSkip
}: {
  editor: EditorProps;
  mode: 'onboarding' | 'import';
  datesAlreadySet?: boolean;
  onComplete: (savedCourseIds: string[]) => void;
  onAddManual: () => void;
  onSkip: () => void;
}) {
  const { s, save, dirty, refresh } = editor;
  const [step, setStep] = useState<'upload' | 'review'>('upload');
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [useSemesterYear, setUseSemesterYear] = useState(false);
  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [restored, setRestored] = useState<SavedCourseSetup>();
  const [queueLoaded, setQueueLoaded] = useState(false);
  const [storageWarning, setStorageWarning] = useState(false);
  const draftWrites = useRef(Promise.resolve());
  const writeGeneration = useRef(0);
  const migratingLegacy = useRef(false);
  const [batchSaving, setBatchSaving] = useState(false);
  const [batchMessage, setBatchMessage] = useState('');
  const [savedIds, setSavedIds] = useState<string[]>([]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const addMoreRef = useRef<HTMLInputElement>(null);
  const fileInputId = useId();
  const semesterId = s.semester.id;

  useEffect(() => {
    let active = true;
    void Promise.all([loadCourseSetup(semesterId), loadImportQueue(semesterId)])
      .then(([saved, batch]) => {
        if (!active) return;
        setRestored(saved);
        if (batch?.length) {
          setQueue(
            batch.map(item => ({
              ...item,
              status: item.draft && item.preview ? 'ready' : 'error',
              error: item.error ?? (!item.preview ? 'Reading was interrupted. Try the file again.' : undefined)
            }))
          );
          setStep('review');
        }
      })
      .catch(() => {
        if (active) setStorageWarning(true);
      })
      .finally(() => {
        if (active) setQueueLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [semesterId]);

  useEffect(() => {
    if (!queueLoaded) return;
    const generation = ++writeGeneration.current;
    const includesLegacy = migratingLegacy.current;
    const unfinished = queue
      .filter(item => item.status !== 'saved')
      .map(({ id, file, preview, draft, progress, acceptedBounds, error }) => ({
        id,
        file,
        preview,
        draft,
        progress,
        acceptedBounds,
        error
      }));
    draftWrites.current = draftWrites.current
      .catch(() => {})
      .then(async () => {
        if (generation !== writeGeneration.current) return;
        await saveImportQueue(semesterId, unfinished);
        if (includesLegacy && migratingLegacy.current) {
          await discardCourseSetup(semesterId);
          migratingLegacy.current = false;
        }
        if (generation === writeGeneration.current) setStorageWarning(false);
      })
      .catch(() => {
        if (generation === writeGeneration.current) setStorageWarning(true);
      });
  }, [queue, queueLoaded, semesterId]);

  const hasUnsavedWork = queue.some(item => item.status !== 'saved' && item.status !== 'error');
  useEffect(() => {
    dirty(hasUnsavedWork && !inspectingId && storageWarning, 'bulk-onboarding');
    return () => {
      dirty(false, 'bulk-onboarding');
    };
  }, [hasUnsavedWork, inspectingId, storageWarning]);

  async function processFile(itemId: string, file: File, manual = false) {
    setQueue(prev =>
      prev.map(item => (item.id === itemId ? { ...item, status: 'reading', error: undefined } : item))
    );
    try {
      if (!ALLOWED_SYLLABUS_EXT.test(file.name)) {
        throw new Error('Unsupported file type. Choose a PDF, DOCX, or TXT syllabus.');
      }
      if (file.size > MAX_SYLLABUS_BYTES) {
        throw new Error('File is larger than 10 MB.');
      }
      const base64 = await readCourseSource(file);
      const preview = await callService('importSyllabus', {
        filename: file.name,
        pdfBase64: base64,
        useSemesterYear,
        manual
      });
      const draft = structuredClone(preview.draft!);
      setQueue(prev =>
        prev.map(item => {
          if (item.id !== itemId) return item;
          const next: QueueItem = { ...item, preview, draft, status: 'ready', error: undefined };
          const blockers = itemBlockers(next, s, prev);
          return { ...next, status: blockers.length ? 'attention' : 'ready' };
        })
      );
    } catch (failure) {
      setQueue(prev =>
        prev.map(item =>
          item.id === itemId
            ? { ...item, status: 'error', error: cleanError(failure, 'Could not read this syllabus.') }
            : item
        )
      );
    }
  }

  function addFiles(files: FileList | File[]) {
    const list = Array.from(files);
    if (!queueLoaded || !list.length) return;
    const entries: QueueItem[] = list.map(file => ({
      id: crypto.randomUUID(),
      file,
      status: 'reading'
    }));
    setQueue(prev => [...prev, ...entries]);
    setStep('review');
    setBatchMessage('');
    for (const entry of entries) {
      void processFile(entry.id, entry.file, false);
    }
  }

  function updateItem(id: string, updater: (item: QueueItem) => QueueItem) {
    setQueue(prev =>
      prev.map(item => {
        if (item.id !== id) return item;
        const updated = updater(item);
        if (updated.status === 'saved' || updated.status === 'reading' || updated.status === 'saving') {
          return updated;
        }
        if (!updated.draft) return updated;
        const blockers = itemBlockers(updated, s, prev);
        return { ...updated, status: blockers.length ? 'attention' : 'ready' };
      })
    );
  }

  function removeItem(id: string) {
    setQueue(prev => {
      const next = prev.filter(item => item.id !== id);
      if (!next.length) setStep('upload');
      return next;
    });
  }

  function resumeRestoredDraft() {
    if (!restored) return;
    migratingLegacy.current = true;
    const id = crypto.randomUUID();
    const item: QueueItem = {
      id,
      file: restored.source.file,
      preview: restored.preview,
      draft: structuredClone(restored.progress?.draft ?? restored.preview.draft!),
      acceptedBounds: restored.progress?.acceptedBounds,
      progress: restored.progress,
      status: 'ready'
    };
    setQueue(prev => [...prev, item]);
    setStep('review');
    setInspectingId(id);
    setRestored(undefined);
  }

  async function saveCourseItem(item: QueueItem, latestContext: StudentContext): Promise<{ courseId: string; reused: boolean }> {
    if (!item.preview || !item.draft) throw new Error('Syllabus data is incomplete.');
    if (item.preview.semesterId !== latestContext.semester.id) {
      throw new Error('The active semester changed. Return to the original semester to continue.');
    }
    const blockers = itemBlockers(item, latestContext, []);
    if (blockers.length) throw new Error('Review this course against the latest semester records before saving.');
    const clean = sanitizeDraftActivities(item.draft);
    const offeredBounds = reviewedSemesterBounds(clean, latestContext.semester);
    const extendSemester =
      offeredBounds &&
      offeredBounds.start === item.acceptedBounds?.start &&
      offeredBounds.end === item.acceptedBounds?.end
        ? item.acceptedBounds
        : undefined;
    const includedAssessments = clean.assessments.filter(a => a.include !== false);
    const includedActivities = (clean.activities || []).filter(a => a.include !== false);
    const result = await services.confirmSyllabus({
      importKey: item.preview.importKey!,
      sourceRevision: latestContext.revision,
      semesterId: latestContext.semester.id,
      filename: item.file.name,
      pdfBase64: await readCourseSource(item.file),
      extendSemester,
      draft: { ...clean, assessments: includedAssessments, activities: includedActivities }
    });
    return { courseId: result.courseId, reused: result.reused };
  }

  async function saveReadyCourses() {
    const candidates = queue.filter(
      item =>
        item.status !== 'saved' &&
        item.status !== 'reading' &&
        item.status !== 'error' &&
        item.draft &&
        itemBlockers(item, s, queue).length === 0
    );
    if (!candidates.length) return;
    setBatchSaving(true);
    setBatchMessage('');
    const newlySaved: string[] = [];
    let failedCount = 0;
    try {
      await save(
        async () => {
          for (const candidate of candidates) {
            setQueue(prev =>
              prev.map(row => (row.id === candidate.id ? { ...row, status: 'saving', error: undefined } : row))
            );
            try {
              const latest = await services.getStudentContext({});
              const result = await saveCourseItem(candidate, latest);
              newlySaved.push(result.courseId);
              setQueue(prev =>
                prev.map(row =>
                  row.id === candidate.id
                    ? { ...row, status: 'saved', savedCourseId: result.courseId, reused: result.reused, error: undefined }
                    : row
                )
              );
            } catch (failure) {
              failedCount++;
              setQueue(prev =>
                prev.map(row =>
                  row.id === candidate.id
                    ? { ...row, status: 'attention', error: cleanError(failure, 'Could not save this course.') }
                    : row
                )
              );
            }
          }
        },
        () =>
          newlySaved.length
            ? `${newlySaved.length} ${newlySaved.length === 1 ? 'course' : 'courses'} added to ${s.semester.label}.`
            : 'Review the highlighted course details.'
      );
    } catch {
      // Top-level save toast handles errors.
    } finally {
      setBatchSaving(false);
    }

    const combinedSaved = [...savedIds, ...newlySaved];
    setSavedIds(combinedSaved);
    if (failedCount === 0 && queue.every(item => item.status === 'saved' || candidates.some(c => c.id === item.id))) {
      dirty(false, 'bulk-onboarding');
      onComplete(combinedSaved);
    } else if (newlySaved.length > 0 && failedCount > 0) {
      setBatchMessage(
        `Saved ${newlySaved.length} ${newlySaved.length === 1 ? 'course' : 'courses'}. Review the remaining item below.`
      );
    }
  }

  const inspecting = inspectingId ? queue.find(item => item.id === inspectingId) : undefined;
  if (inspecting && inspecting.preview) {
    const initialProgress: SetupProgress = inspecting.progress ?? {
      draft: inspecting.draft ?? inspecting.preview.draft!,
      section: 'Resolve',
      advanced: false,
      checked: [],
      courseId: '',
      revision: inspecting.preview.sourceRevision ?? s.revision,
      acceptedBounds: inspecting.acceptedBounds
    };
    return (
      <section className="onboarding-page is-wide">
        <div className="section-heading">
          <button type="button" className="secondary" onClick={() => setInspectingId(null)}>
            ← Back to uploaded syllabi
          </button>
          <span className="quiet">{inspecting.file.name}</span>
        </div>
        <div className="card setup-assistant workspace-section">
          <SyllabusReview
            s={s}
            preview={inspecting.preview}
            source={{ file: inspecting.file }}
            savedProgress={initialProgress}
            batchCodes={otherBatchCodes(inspecting, queue)}
            onProgress={progress => {
              updateItem(inspecting.id, row => ({
                ...row,
                draft: progress.draft,
                acceptedBounds: progress.acceptedBounds,
                progress
              }));
            }}
            save={save}
            refresh={refresh}
            dirty={value => dirty(value && storageWarning, 'syllabus-draft')}
            onSaved={courseId => {
              setQueue(prev =>
                prev.map(row =>
                  row.id === inspecting.id ? { ...row, status: 'saved', savedCourseId: courseId, error: undefined } : row
                )
              );
              setSavedIds(prev => [...prev, courseId]);
              setInspectingId(null);
            }}
          />
        </div>
      </section>
    );
  }

  const readyCount = queue.filter(
    item =>
      item.status !== 'saved' &&
      item.status !== 'reading' &&
      item.status !== 'error' &&
      item.draft &&
      itemBlockers(item, s, queue).length === 0
  ).length;
  const readingCount = queue.filter(item => item.status === 'reading').length;
  const savedCount = queue.filter(item => item.status === 'saved').length;

  return (
    <section className="onboarding-page" aria-labelledby="onboarding-title">
      <div className="onboarding-hero">
        <div className="section-heading">
          <h1 id="onboarding-title" tabIndex={-1}>
            Import syllabi
          </h1>
          <button type="button" className="secondary" onClick={onSkip}>
            Back to courses
          </button>
        </div>
        <p>Upload one or more PDF, DOCX, or text syllabi for {s.semester.label}.</p>
      </div>

      {storageWarning && (
        <p className="syllabus-issue" role="status">
          Draft storage is unavailable. Keep this page open until you save the courses.
        </p>
      )}

      {step === 'upload' && (
        <div className="settings-stack">
          {restored && (
            <div className="schedule-notice">
              <div>
                <strong>Unfinished syllabus review found</strong>
                <p>{restored.source.file.name} is saved on this device.</p>
              </div>
              <div className="form-actions">
                <button type="button" onClick={resumeRestoredDraft}>
                  Resume review
                </button>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    void discardCourseSetup(semesterId).catch(() => {});
                    setRestored(undefined);
                  }}
                >
                  Discard
                </button>
              </div>
            </div>
          )}

          <div className="workspace-section">
            <label
              htmlFor={fileInputId}
              className={'bulk-dropzone' + (dragging ? ' dragging' : '')}
              onDragOver={event => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={event => {
                event.preventDefault();
                setDragging(false);
                if (event.dataTransfer.files?.length) addFiles(event.dataTransfer.files);
              }}
            >
              <strong>Drop your course syllabi here</strong>
              <span>Select one or multiple PDF, DOCX, or TXT files (up to 10 MB each).</span>
              <span className="dropzone-cta" aria-hidden="true">
                Choose syllabus files
              </span>
              <input
                id={fileInputId}
                ref={fileInputRef}
                className="sr-only"
                type="file"
                multiple
                disabled={!queueLoaded}
                accept=".pdf,.docx,.txt"
                onChange={event => {
                  if (event.target.files?.length) addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
            </label>
            <details className="workspace-disclosure">
              <summary>Import options</summary>
              <div className="disclosure-body">
                <label>
                  <input
                    type="checkbox"
                    checked={useSemesterYear}
                    onChange={e => setUseSemesterYear(e.target.checked)}
                  />
                  Use {s.semester.start.slice(0, 4)} for syllabus dates that omit the year
                </label>
              </div>
            </details>
          </div>

          <div className="onboarding-footer">
            <div className="form-actions">
              <button type="button" className="secondary" onClick={onAddManual}>
                Add a course manually
              </button>
            </div>
            <small>All processing stays local on your device.</small>
          </div>
        </div>
      )}

      {step === 'review' && (
        <div className="settings-stack">
          <div className="section-heading">
            <div>
              <h2>Review extracted courses</h2>
              <p className="quiet" role="status" aria-live="polite">
                {readingCount > 0
                  ? `Reading ${readingCount} ${readingCount === 1 ? 'syllabus' : 'syllabi'}…`
                  : `${queue.length} ${queue.length === 1 ? 'file' : 'files'} · ${savedCount} saved · ${readyCount} ready`}
              </p>
            </div>
            <div className="form-actions">
              <input
                ref={addMoreRef}
                type="file"
                multiple
                accept=".pdf,.docx,.txt"
                className="sr-only"
                aria-label="Add more syllabi"
                onChange={event => {
                  if (event.target.files?.length) addFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <button
                type="button"
                className="secondary"
                disabled={batchSaving}
                onClick={() => addMoreRef.current?.click()}
              >
                Add more syllabi
              </button>
            </div>
          </div>

          {batchMessage && (
            <p className="syllabus-issue" role="status">
              {batchMessage}
            </p>
          )}

          <div className="import-queue">
            {queue.map(item => {
              const clean = item.draft ? sanitizeDraftActivities(item.draft) : undefined;
              const blockers = item.status === 'saved' ? [] : itemBlockers(item, s, queue);
              const includedAssessments = clean ? clean.assessments.filter(a => a.include !== false) : [];
              const datedAssessments = includedAssessments.filter(a => a.dueDate && !a.aggregate && !a.optional);
              const classes = clean
                ? (clean.activities || []).filter(row => row.include !== false && isClassKind(row.kind) && !row.optional)
                : [];
              const timedClasses = classes.filter(hasDraftClassTimes);
              const allClassesConfirmed = timedClasses.length > 0 && timedClasses.every(row => row.confirmed);
              const cardTone =
                item.status === 'error'
                  ? 'state-error'
                  : item.status === 'saved'
                    ? 'state-saved'
                    : blockers.length > 0 || item.error
                      ? 'state-attention'
                      : '';

              return (
                <article key={item.id} className={'import-course-card ' + cardTone}>
                  <div className="import-course-head">
                    <div className="import-course-title">
                      <h3>
                        {item.draft?.courseCode || item.draft?.courseName
                          ? [item.draft.courseCode, item.draft.courseName].filter(Boolean).join(' · ')
                          : item.file.name}
                      </h3>
                      <small>{item.file.name}</small>
                    </div>
                    <div className="form-actions">
                      {item.status === 'reading' && (
                        <span className="status-badge tone-accent">
                          <span className="spinner" aria-hidden="true" /> Reading
                        </span>
                      )}
                      {item.status === 'saving' && (
                        <span className="status-badge tone-accent">
                          <span className="spinner" aria-hidden="true" /> Saving
                        </span>
                      )}
                      {item.status === 'saved' && (
                        <span className="status-badge tone-ok">
                          {item.reused ? 'Already imported' : 'Saved'}
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="status-badge tone-error">Could not read</span>
                      )}
                      {(item.status === 'ready' || item.status === 'attention') &&
                        (blockers.length > 0 || item.error ? (
                          <span className="status-badge tone-warn">Needs attention</span>
                        ) : (
                          <span className="status-badge tone-ok">Ready</span>
                        ))}
                    </div>
                  </div>

                  {item.status === 'error' && (
                    <>
                      <p role="alert">{item.error}</p>
                      <div className="form-actions">
                        <button
                          type="button"
                          className="secondary"
                          onClick={() => void processFile(item.id, item.file, false)}
                        >
                          Retry
                        </button>
                        {/\.pdf$/i.test(item.file.name) && (
                          <button
                            type="button"
                            className="secondary"
                            onClick={() => void processFile(item.id, item.file, true)}
                          >
                            Enter details manually from PDF
                          </button>
                        )}
                        <button
                          type="button"
                          className="text-button danger"
                          onClick={() => removeItem(item.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  )}

                  {item.draft && item.status !== 'saved' && (
                    <>
                      <div className="import-course-facts">
                        <span>
                          {datedAssessments.length}{' '}
                          {datedAssessments.length === 1 ? 'deadline' : 'deadlines'} found
                        </span>
                        <span>
                          {timedClasses.length}{' '}
                          {timedClasses.length === 1 ? 'class schedule' : 'class schedules'} found
                        </span>
                      </div>
                      {item.error && (
                        <p className="syllabus-issue" role="alert">
                          {item.error}
                        </p>
                      )}
                      {timedClasses.length > 0 && (
                        <label>
                          <input
                            type="checkbox"
                            checked={allClassesConfirmed}
                            onChange={e => {
                              const confirmed = e.target.checked;
                              updateItem(item.id, row => ({
                                ...row,
                                draft: {
                                  ...row.draft!,
                                  activities: row.draft!.activities?.map(a =>
                                    a.include !== false &&
                                    isClassKind(a.kind) &&
                                    !a.optional &&
                                    hasDraftClassTimes(a)
                                      ? { ...a, confirmed }
                                      : a
                                  )
                                }
                              }));
                            }}
                          />
                          <span>
                            Add class times to my calendar
                            <small> ({timedClasses.map(formatClassSummary).join(' · ')})</small>
                          </span>
                        </label>
                      )}
                      <div className="form-actions">
                        <button
                          type="button"
                          className="secondary"
                          disabled={batchSaving}
                          onClick={() => setInspectingId(item.id)}
                        >
                          {blockers.length ? 'Review required details' : 'Review syllabus'}
                        </button>
                        <button
                          type="button"
                          className="text-button danger"
                          disabled={batchSaving}
                          onClick={() => removeItem(item.id)}
                        >
                          Remove
                        </button>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>

          <div className="onboarding-footer">
            <div className="form-actions">
              {readyCount > 0 && (
                <button
                  type="button"
                  disabled={batchSaving || readingCount > 0}
                  onClick={() => void saveReadyCourses()}
                >
                  {batchSaving
                    ? 'Saving courses…'
                    : `Save ${readyCount} ${readyCount === 1 ? 'course' : 'courses'} & continue`}
                </button>
              )}
              {readyCount === 0 && savedCount > 0 && (
                <button type="button" disabled={batchSaving} onClick={() => onComplete(savedIds)}>
                  Done
                </button>
              )}
              <button type="button" className="text-button" disabled={batchSaving} onClick={onAddManual}>
                Add a course manually
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
